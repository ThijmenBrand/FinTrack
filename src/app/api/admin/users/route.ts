import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api-errors";
import { adminDb as db } from "@/db";
import { sql } from "drizzle-orm";
import { withAdmin, hashPassword } from "@/lib/auth";
import { validatePassword, validateName, validateEmail } from "@/lib/validation";
import { logAudit, getRequestMeta } from "@/lib/audit";
import { headers } from "next/headers";
import { discardLogosAfter } from "@/lib/recurring-logo";
import { enqueueJob } from "@/lib/jobs/enqueue";
import { JOB_PRIORITY } from "@/lib/jobs/types";

async function logAdminAction(
  adminId: string,
  action: string,
  targetUserId: string,
  details?: Record<string, unknown>,
) {
  const hdrs = await headers();
  const { ipAddress, userAgent } = getRequestMeta(hdrs);
  await logAudit({
    userId: adminId,
    category: "admin",
    action,
    targetId: targetUserId,
    targetType: "user",
    details,
    ipAddress,
    userAgent,
  });
}

// GET /api/admin/users — list all users
export async function GET() {
  return withAdmin(async (session) => {
    const result = await db.run(sql`
      SELECT
        u.id, u.name, u.image, u.role, u.created_at,
        u.banned, u.ban_reason, u.email, u.email_verified,
        (SELECT MAX(s.updated_at) FROM session s WHERE s.user_id = u.id) AS last_active,
        (SELECT COUNT(*) FROM accounts a WHERE a.user_id = u.id) AS account_count,
        (SELECT COUNT(*) FROM transactions t WHERE t.user_id = u.id) AS transaction_count,
        (SELECT COUNT(*) FROM passkey pk WHERE pk.user_id = u.id) AS passkey_count,
        u.two_factor_enabled
      FROM "user" u
      ORDER BY u.created_at ASC
    `);

    return NextResponse.json(
      result.rows.map((row: Record<string, unknown>) => ({
        id: row.id,
        displayName: row.name,
        imageUrl: row.image ?? null,
        email: row.email,
        emailVerified: Number(row.email_verified) === 1,
        role: row.role === "admin" ? "admin" : "user",
        isAdmin: row.role === "admin",
        isCurrentUser: row.id === session.userId,
        createdAt: row.created_at,
        lastActive: row.last_active ?? null,
        accountCount: Number(row.account_count) || 0,
        transactionCount: Number(row.transaction_count) || 0,
        passkeyCount: Number(row.passkey_count) || 0,
        twoFactorEnabled: Number(row.two_factor_enabled) === 1,
        banned: Number(row.banned) === 1,
        banReason: (row.ban_reason as string) ?? null,
      }))
    );
  }, "Failed to fetch users");
}

// Accounts are created by invite only — see /api/admin/invites.

// PUT /api/admin/users — update user (reset password, change display name or
// email, toggle verified/admin, ban, reset two-factor)
export async function PUT(request: NextRequest) {
  return withAdmin(async (session) => {
    const { id, password, displayName, email, emailVerified, isAdmin, banned, banReason, resetTwoFactor } =
      await request.json();

    if (!id) {
      return NextResponse.json(
        { error: "User ID is required" },
        { status: 400 }
      );
    }

    const now = Date.now();

    if (password) {
      const passwordError = validatePassword(password);
      if (passwordError) {
        return NextResponse.json({ error: passwordError }, { status: 400 });
      }
      const hashedPassword = await hashPassword(password);
      await db.run(
        sql`UPDATE account SET password = ${hashedPassword}, updated_at = ${now} WHERE user_id = ${id} AND provider_id = 'credential'`
      );
      // An admin resetting someone's password is usually a lockout or a
      // takeover being undone. Every session of theirs goes too, or whoever
      // prompted the reset keeps the cookie they already hold.
      await db.run(sql`DELETE FROM session WHERE user_id = ${id}`);
      await logAdminAction(session.userId, "password_reset", id);
    }

    if (displayName !== undefined) {
      const displayCheck = validateName(displayName);
      if (!displayCheck.ok) {
        return apiError(displayCheck.error, 400, displayCheck.vars);
      }
      await db.run(
        sql`UPDATE "user" SET name = ${displayCheck.value}, updated_at = ${now} WHERE id = ${id}`
      );
      await logAdminAction(session.userId, "display_name_change", id, { displayName: displayCheck.value });
    }

    if (email !== undefined) {
      const emailError = validateEmail(email);
      if (emailError) {
        return NextResponse.json({ error: emailError }, { status: 400 });
      }
      const cleanEmail = (email as string).trim().toLowerCase();
      // A new address is unproven, so verification drops until an admin (or a
      // verification link) says otherwise. NOT EXISTS keeps the unique check atomic.
      const updated = await db.run(sql`
        UPDATE "user" SET email = ${cleanEmail}, email_verified = 0, updated_at = ${now}
        WHERE id = ${id}
          AND NOT EXISTS (SELECT 1 FROM "user" WHERE email = ${cleanEmail} AND id <> ${id})
      `);
      if (Number(updated.rowsAffected) === 0) {
        return apiError("api.emailInUse", 409);
      }
      await logAdminAction(session.userId, "email_change", id, { email: cleanEmail });
    }

    if (emailVerified !== undefined) {
      if (typeof emailVerified !== "boolean") {
        return NextResponse.json({ error: "emailVerified must be a boolean" }, { status: 400 });
      }
      await db.run(
        sql`UPDATE "user" SET email_verified = ${emailVerified ? 1 : 0}, updated_at = ${now} WHERE id = ${id}`
      );
      await logAdminAction(session.userId, "email_verified_change", id, { emailVerified });
    }

    if (isAdmin !== undefined) {
      if (typeof isAdmin !== "boolean") {
        return NextResponse.json({ error: "isAdmin must be a boolean" }, { status: 400 });
      }
      // Prevent demoting yourself — guarantees at least one admin remains
      if (id === session.userId) {
        return apiError("api.cannotChangeOwnRole", 400);
      }
      await db.run(
        sql`UPDATE "user" SET role = ${isAdmin ? 'admin' : 'user'}, updated_at = ${now} WHERE id = ${id}`
      );
      await logAdminAction(session.userId, "role_change", id, { newRole: isAdmin ? "admin" : "user" });
    }

    if (banned !== undefined) {
      if (typeof banned !== "boolean") {
        return NextResponse.json({ error: "banned must be a boolean" }, { status: 400 });
      }
      // Prevent banning yourself — combined with the self-delete and self-role
      // guards, at least one working admin always remains.
      if (id === session.userId) {
        return apiError("api.cannotBanSelf", 400);
      }
      const reason = banned && typeof banReason === "string" && banReason.trim()
        ? banReason.trim().slice(0, 500)
        : null;
      await db.run(
        sql`UPDATE "user" SET banned = ${banned ? 1 : 0}, ban_reason = ${reason}, ban_expires = NULL, updated_at = ${now} WHERE id = ${id}`
      );
      if (banned) {
        // Revoke open sessions immediately — the sign-in block alone would let
        // an existing session live until it expires.
        await db.run(sql`DELETE FROM session WHERE user_id = ${id}`);
      }
      await logAdminAction(session.userId, banned ? "user_ban" : "user_unban", id, reason ? { reason } : undefined);
    }

    if (resetTwoFactor !== undefined) {
      if (resetTwoFactor !== true) {
        return NextResponse.json({ error: "resetTwoFactor must be true" }, { status: 400 });
      }
      // Your own 2FA is turned off from your profile, with your password. From
      // here it would bounce you to /backoffice/security mid-session.
      if (id === session.userId) {
        return apiError("api.cannotResetOwnTwoFactor", 400);
      }
      // Same steps as Better Auth's own disable — flag off, secret and backup
      // codes gone — plus every trusted-device record (the plugin only clears
      // the one on the calling browser) and every open session, so the next
      // sign-in is password-only and the user can enrol a new authenticator.
      await db.transaction(async (tx) => {
        await tx.run(sql`UPDATE "user" SET two_factor_enabled = 0, updated_at = ${now} WHERE id = ${id}`);
        await tx.run(sql`DELETE FROM "twoFactor" WHERE user_id = ${id}`);
        await tx.run(sql`DELETE FROM verification WHERE value = ${id} AND identifier LIKE ${"trust-device-%"}`);
        await tx.run(sql`DELETE FROM session WHERE user_id = ${id}`);
      });
      await logAdminAction(session.userId, "two_factor_reset", id);
    }

    return NextResponse.json({ success: true });
  }, "Failed to update user");
}

// DELETE /api/admin/users?id=X — delete a user and all their data
export async function DELETE(request: NextRequest) {
  return withAdmin(async (session) => {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json(
        { error: "User ID is required" },
        { status: 400 }
      );
    }

    // Prevent deleting yourself
    if (id === session.userId) {
      return apiError("api.cannotDeleteSelf", 400);
    }

    // Bank sync first: their consents must be ended at the bank while the
    // key that can do so still exists. That is the worker's job, so hand it
    // over and have the admin come back once it is done.
    const bank = await db.run(sql`SELECT id FROM bank_credentials WHERE user_id = ${id}`);
    const credentialId = (bank.rows[0] as Record<string, unknown> | undefined)?.id as string | undefined;
    if (credentialId) {
      await enqueueJob(id, "bank.delete_credential", { credentialId }, {
        priority: JOB_PRIORITY.interactive,
        dedupeKey: `credential-delete:${id}`,
      });
      return apiError("api.userBankSyncRemoving", 409);
    }

    // Look up the target user's name before deletion for the audit log
    const targetUser = await db.run(sql`SELECT name FROM "user" WHERE id = ${id}`);
    const targetName = (targetUser.rows[0] as Record<string, unknown>)?.name as string | undefined;

    // Log before delete since the target user row will be cascade-deleted
    await logAdminAction(session.userId, "user_delete", id, { displayName: targetName });

    // budget_sub_lines is cleaned up by hand: libsql connections don't
    // guarantee foreign_keys=ON, so the ON DELETE CASCADE on its user_id may
    // never fire and would leave the account's sub-line names and amounts
    // behind. Every write path that removes a parent row does the same.
    await db.run(sql`DELETE FROM budget_sub_lines WHERE user_id = ${id}`);
    // Pot budget lines likewise, categories before the lines they hang off.
    // Rows point at pot categories with no ON DELETE; let go of them first.
    await db.run(sql`UPDATE transactions SET pot_category_id = NULL WHERE user_id = ${id}`);
    await db.run(sql`DELETE FROM pot_budget_line_pot_categories WHERE user_id = ${id}`);
    await db.run(sql`DELETE FROM pot_budget_line_categories WHERE user_id = ${id}`);
    await db.run(sql`DELETE FROM pot_budget_lines WHERE user_id = ${id}`);
    await db.run(sql`DELETE FROM pot_categories WHERE user_id = ${id}`);
    // Same for what bank sync leaves behind (credentials are gone by now —
    // see above). Children before parents, in case FKs ARE enforced.
    for (const table of [
      "bank_account_links",
      "bank_connections",
      "bank_auth_states",
      "bank_credentials",
      "step_up_grants",
      "step_up_challenges",
      "jobs",
      // Derived stories, rebuilt from transactions on demand — but a row left
      // behind would hold a whole year of the deleted user's figures in its
      // JSON payload.
      "wrapped_snapshots",
    ]) {
      await db.run(sql`DELETE FROM ${sql.identifier(table)} WHERE user_id = ${id}`);
    }

    // Delete user (cascade will handle related data), then the logo files of
    // the recurring plans that went with them.
    await discardLogosAfter({ userId: id }, () => db.run(sql`DELETE FROM "user" WHERE id = ${id}`));

    return NextResponse.json({ success: true });
  }, "Failed to delete user");
}
