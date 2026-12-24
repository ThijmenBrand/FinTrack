/**
 * Reset password for a user in the SQLite database (data/finance.db).
 *
 * Usage:
 *   npx tsx scripts/reset-password.ts
 *
 * Run it from the repo root, on the machine that holds the database file.
 */

import readline from "readline";
import fs from "fs";
import { createClient } from "@libsql/client";
import { databasePath } from "../src/db/path";
import { hashPassword } from "../src/lib/password-hash";
import { validatePassword } from "../src/lib/validation";

// ── Helpers ──────────────────────────────────────────────────

function prompt(question: string, hidden = false): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  return new Promise((resolve) => {
    if (hidden) {
      process.stdout.write(question);
      const stdin = process.stdin;
      const wasRaw = stdin.isRaw;
      if (stdin.isTTY) stdin.setRawMode(true);

      let input = "";
      const onData = (char: Buffer) => {
        const c = char.toString();
        if (c === "\n" || c === "\r") {
          stdin.removeListener("data", onData);
          if (stdin.isTTY) stdin.setRawMode(wasRaw ?? false);
          process.stdout.write("\n");
          rl.close();
          resolve(input);
        } else if (c === "\u0003") {
          process.exit(1);
        } else if (c === "\u007F" || c === "\b") {
          input = input.slice(0, -1);
        } else {
          input += c;
        }
      };
      stdin.on("data", onData);
    } else {
      rl.question(question, (answer) => {
        rl.close();
        resolve(answer);
      });
    }
  });
}

// ── Main ─────────────────────────────────────────────────────

async function main() {
  const file = databasePath();
  // createClient would silently create an empty database here.
  if (!fs.existsSync(file)) {
    console.error(`Error: no database at ${file}. Run this from the repo root.`);
    process.exit(1);
  }

  const client = createClient({ url: `file:${file}`, timeout: 5_000 });

  // List users
  const users = await client.execute(
    "SELECT id, name FROM user",
  );

  if (users.rows.length === 0) {
    console.error("No users found in database.");
    process.exit(1);
  }

  console.log("\nUsers:");
  users.rows.forEach((row, i) => {
    console.log(`  ${i + 1}. ${row.name}`);
  });

  const choice = await prompt("\nSelect user number: ");
  const idx = parseInt(choice, 10) - 1;
  if (isNaN(idx) || idx < 0 || idx >= users.rows.length) {
    console.error("Invalid selection.");
    process.exit(1);
  }

  const userId = users.rows[idx].id as string;
  const name = users.rows[idx].name as string;

  const password = await prompt("New password (min 10 chars): ", true);
  const invalid = validatePassword(password);
  if (invalid) {
    console.error(invalid);
    process.exit(1);
  }

  const confirm = await prompt("Confirm password: ", true);
  if (password !== confirm) {
    console.error("Passwords do not match.");
    process.exit(1);
  }

  const hash = await hashPassword(password);

  await client.execute({
    sql: "UPDATE account SET password = ? WHERE user_id = ? AND provider_id = 'credential'",
    args: [hash, userId],
  });

  console.log(`\nPassword reset successfully for user "${name}".`);
  process.exit(0);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
