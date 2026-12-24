"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import {
  Landmark,
  ChevronLeft,
  ChevronRight,
  Sun,
  Moon,
  Heart,
  Monitor,
  LogOut,
  User,
  Settings,
  Check,
} from "lucide-react";
import { useState } from "react";
import { useTheme } from "next-themes";
import { useIsHydrated, useMediaQuery } from "@/hooks/use-browser";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { NAV_SECTIONS, PRIMARY_NAV, useSecondaryNav, useSessionUser } from "@/components/nav-shared";
import { UserAvatar } from "@/components/user-avatar";
import { FeedbackButton } from "@/components/feedback-dialog";
import { BudgetScopeSelect } from "@/components/budget-scope-select";
import { useI18n } from "@/lib/i18n/client";

export function Sidebar() {
  const { t } = useI18n();
  const navigation = [...PRIMARY_NAV, ...useSecondaryNav()];
  const sections = NAV_SECTIONS.map((section) => ({
    section,
    items: navigation.filter((i) => i.section === section),
  })).filter((g) => g.items.length > 0);
  const pathname = usePathname();
  // Below xl the full sidebar eats too much of the page, so it starts as the
  // icon rail there; a manual toggle wins until the page is reloaded.
  const narrow = useMediaQuery("(max-width: 1279.98px)");
  const [override, setOverride] = useState<boolean | null>(null);
  const collapsed = override ?? narrow;
  const mounted = useIsHydrated();
  const { theme, setTheme } = useTheme();
  const { user, logout } = useSessionUser();

  return (
    <aside
      className={cn(
        "glass-chrome relative z-10 my-3 ml-3 hidden flex-col rounded-2xl border transition-[width] duration-200 md:flex",
        collapsed ? "w-16" : "w-60"
      )}
      style={{ viewTransitionName: "app-sidebar" }}
    >
      {/* Header / Logo */}
      <div className="flex h-16 items-center gap-3 px-4">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg gloss">
          <Landmark className="h-4 w-4" />
        </div>
        {!collapsed && (
          <span className="text-lg font-semibold tracking-tight text-foreground">
            {t("nav.appShortName")}
          </span>
        )}
      </div>

      {/* The budget everything below is scoped to. Directly under the logo,
          where a workspace switcher sits, because that is the promise it
          makes: pick a budget and the app follows. Renders nothing until
          there are two budgets to choose between. */}
      <div className="px-3 has-[button]:pb-2">
        <BudgetScopeSelect collapsed={collapsed} />
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-3 pb-4 pt-3">
        {sections.map((group, i) => (
          <div
            key={group.section}
            className={cn(
              "space-y-1",
              // ponytail: collapsed hides labels, so a rule marks the seam instead
              i > 0 && (collapsed ? "mt-3 border-t pt-3" : "mt-5")
            )}
          >
            {!collapsed && (
              <p className="px-3 pb-1 text-xs font-medium text-muted-foreground">
                {t(group.section)}
              </p>
            )}
            {group.items.map((item) => {
              const isActive =
                item.href === "/"
                  ? pathname === "/"
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isActive
                      ? "bg-raised text-foreground shadow-md"
                      : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  )}
                >
                  <item.icon className={cn("h-4 w-4 shrink-0", isActive && "text-primary")} />
                  {!collapsed && <span>{t(item.labelKey)}</span>}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>

      {/* Feedback — sits with the nav, above the account rule */}
      <div className="px-3 pb-3">
        <FeedbackButton collapsed={collapsed} />
      </div>

      {/* User dropdown */}
      <div className="p-3 pt-0">
        {mounted && user && (
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger
              className={cn(
                "flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition-colors hover:bg-sidebar-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                (pathname === "/profile" ||
                  pathname.startsWith("/settings")) &&
                  "bg-sidebar-accent"
              )}
            >
              <UserAvatar
                name={user.displayName}
                image={user.imageUrl}
                className="h-7 w-7 text-xs"
              />
              {!collapsed && (
                <span className="truncate text-sm font-medium text-sidebar-foreground">
                  {user.displayName}
                </span>
              )}
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="start"
              side="top"
              className="w-56"
            >
              <DropdownMenuItem asChild>
                <Link href="/profile" className="flex items-center gap-2">
                  <User className="h-4 w-4" />
                  {t("nav.profile")}
                </Link>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <Link href="/settings" className="flex items-center gap-2">
                  <Settings className="h-4 w-4" />
                  {t("nav.settings")}
                </Link>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={() => setTheme("system")}
                className="flex items-center gap-2"
              >
                <Monitor className="h-4 w-4" />
                {t("theme.system")}
                {theme === "system" && <Check className="ml-auto h-4 w-4" />}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => setTheme("light")}
                className="flex items-center gap-2"
              >
                <Sun className="h-4 w-4" />
                {t("theme.light")}
                {theme === "light" && <Check className="ml-auto h-4 w-4" />}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => setTheme("dark")}
                className="flex items-center gap-2"
              >
                <Moon className="h-4 w-4" />
                {t("theme.dark")}
                {theme === "dark" && <Check className="ml-auto h-4 w-4" />}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => setTheme("pink")}
                className="flex items-center gap-2"
              >
                <Heart className="h-4 w-4 fill-current" />
                {t("theme.pink")}
                {theme === "pink" && <Check className="ml-auto h-4 w-4" />}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={logout}
                className="flex items-center gap-2 text-destructive focus:text-destructive"
              >
                <LogOut className="h-4 w-4" />
                {t("nav.logout")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {/* Collapse toggle */}
      <button
        onClick={() => setOverride(!collapsed)}
        aria-label={collapsed ? t("nav.expandSidebar") : t("nav.collapseSidebar")}
        className="absolute -right-3 top-20 flex h-6 w-6 items-center justify-center rounded-full border glass-pop text-muted-foreground hover:text-foreground"
      >
        {collapsed ? (
          <ChevronRight className="h-3 w-3" />
        ) : (
          <ChevronLeft className="h-3 w-3" />
        )}
      </button>
    </aside>
  );
}
