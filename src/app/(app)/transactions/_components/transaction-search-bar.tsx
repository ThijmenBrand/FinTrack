"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { MAX_SEARCH_LENGTH, parseDayInput, parseSearch } from "@/lib/search-query";
import { toIsoDate } from "@/lib/utils";
import { describeAmount, describeRange } from "./search-reading";
import {
  getFinancialMonthRange,
  getPreviousFinancialMonth,
} from "@/lib/financial-month";
import type { Account, Category, Pot, Tag } from "@/types/api";
import { useI18n } from "@/lib/i18n/client";
import { useMediaQuery } from "@/hooks/use-browser";
import type { I18n, MessageKey } from "@/lib/i18n/translate";

export const TYPE_OPTIONS: { value: string; labelKey: MessageKey }[] = [
  { value: "income", labelKey: "tx.type.income" },
  { value: "expense", labelKey: "tx.type.expense" },
  { value: "internal_transfer", labelKey: "tx.type.internalTransfer" },
  { value: "reimbursement", labelKey: "tx.type.reimbursement" },
];

export const PERIOD_OPTIONS: { value: string; labelKey: MessageKey }[] = [
  { value: "this-month", labelKey: "tx.period.thisMonth" },
  { value: "last-month", labelKey: "tx.period.lastMonth" },
  { value: "last-3-months", labelKey: "tx.period.last3Months" },
  { value: "last-6-months", labelKey: "tx.period.last6Months" },
  { value: "this-year", labelKey: "tx.period.thisYear" },
  { value: "last-year", labelKey: "tx.period.lastYear" },
];

// The `key:value` tokens are query syntax, not prose — they stay in English so
// a filter URL means the same thing whatever language the UI is in. Only the
// human-readable description beside each suggestion is translated.
const FILTER_KEYS = ["account", "category", "tag", "type", "period", "pot"] as const;

const FILTER_KEY_LABELS: Record<string, MessageKey> = {
  account: "tx.search.key.account",
  category: "tx.search.key.category",
  tag: "tx.search.key.tag",
  type: "tx.search.key.type",
  period: "tx.search.key.period",
  pot: "tx.search.key.pot",
};

/** Previews the dates and amounts read from the text, before it is applied. */
function describeSearch(i18n: I18n, raw: string, startDay: number): string {
  const { ranges, amounts } = parseSearch(raw, { today: toIsoDate(new Date()), startDay });
  const read = [
    ...ranges.map((r) => describeRange(r, i18n)),
    ...amounts.map((a) => describeAmount(a, i18n)),
  ];
  return read.length ? read.join(" · ") : i18n.t("tx.search.everything");
}

// Only category and type support exclusion (GitHub-style `-key:value` tokens).
const EXCLUDE_KEYS = ["category", "type"] as const;
type ExcludeKey = (typeof EXCLUDE_KEYS)[number];

interface FilterToken {
  key: string;
  value: string;
  prefix: string; // "" for free-text search, else "account:", "-type:", etc.
  text: string; // displayed value / search text
  exclude?: boolean;
}

// `startDay` is the user's financial-month start (1 = calendar months). The
// month presets go through the same helpers the budgets and insights pages use,
// so "this month" here covers exactly the window those pages total up.
export function computeDateRange(
  period: string,
  startDay: number = 1,
): { from: string; to: string } {
  const now = new Date();
  const yyyy = now.getFullYear();

  switch (period) {
    case "this-month":
      return { from: getFinancialMonthRange(now, startDay).from, to: "" };
    case "last-month":
      return getPreviousFinancialMonth(now, startDay);
    case "last-3-months": {
      const start = new Date(now.getFullYear(), now.getMonth() - 2, 1);
      return { from: getFinancialMonthRange(start, startDay).from, to: "" };
    }
    case "last-6-months": {
      const start = new Date(now.getFullYear(), now.getMonth() - 5, 1);
      return { from: getFinancialMonthRange(start, startDay).from, to: "" };
    }
    case "this-year":
      return { from: `${yyyy}-01-01`, to: "" };
    case "last-year":
      return { from: `${yyyy - 1}-01-01`, to: `${yyyy - 1}-12-31` };
    default:
      return { from: "", to: "" };
  }
}

interface TransactionSearchBarProps {
  search: string;
  accountFilter: string;
  categoryFilters: string[];
  tagFilters: string[];
  typeFilters: string[];
  potFilter: string;
  periodFilter: string;
  dateFromOverride: string;
  dateToOverride: string;
  excludeCategories: string[];
  excludeTypes: string[];
  accounts: Account[];
  categories: Category[];
  tags: Tag[];
  pots: Pot[];
  distinctTypes: string[];
  financialMonthStartDay: number;
  onApply: (key: string, value: string) => void;
  onRemove: (key: string, value?: string) => void;
  onApplyExclude: (key: ExcludeKey, value: string) => void;
  onRemoveExclude: (key: ExcludeKey, value: string) => void;
  onClearAll: () => void;
}

export function TransactionSearchBar({
  search,
  accountFilter,
  categoryFilters,
  tagFilters,
  typeFilters,
  potFilter,
  periodFilter,
  dateFromOverride,
  dateToOverride,
  excludeCategories,
  excludeTypes,
  accounts,
  categories,
  tags,
  pots,
  distinctTypes,
  financialMonthStartDay,
  onApply,
  onRemove,
  onApplyExclude,
  onRemoveExclude,
  onClearAll,
}: TransactionSearchBarProps) {
  const i18n = useI18n();
  const { t, formatDate } = i18n;
  // The syntax examples don't fit a phone-width field; they'd be cut mid-word.
  const compact = useMediaQuery("(max-width: 767px)");
  const [inputValue, setInputValue] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [selectedSuggestion, setSelectedSuggestion] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const suggestionsRef = useRef<HTMLDivElement>(null);

  const activeTokens = useMemo(() => {
    const tokens: FilterToken[] = [];
    if (accountFilter !== "all") {
      // The filter is a comma-separated list (the dashboard links here with its
      // whole account scope) — one chip per account so each removes on its own.
      for (const id of accountFilter.split(",")) {
        const account = accounts.find((a) => a.id === id);
        tokens.push({ key: "account", value: id, prefix: "account:", text: account?.name || id });
      }
    }
    for (const id of categoryFilters) {
      const cat = categories.find((c) => c.id === id);
      tokens.push({ key: "category", value: id, prefix: "category:", text: cat?.name || id });
    }
    for (const id of tagFilters) {
      const tag = tags.find((tg) => tg.id === id);
      tokens.push({ key: "tag", value: id, prefix: "tag:", text: tag?.name || id });
    }
    for (const type of typeFilters) {
      const opt = TYPE_OPTIONS.find((o) => o.value === type);
      tokens.push({ key: "type", value: type, prefix: "type:", text: opt ? t(opt.labelKey) : type });
    }
    if (potFilter !== "all") {
      const pot = pots.find((p) => p.id === potFilter);
      tokens.push({ key: "pot", value: potFilter, prefix: "pot:", text: pot?.name || potFilter });
    }
    for (const id of excludeCategories) {
      const cat = categories.find((c) => c.id === id);
      tokens.push({ key: "category", value: id, prefix: "-category:", text: cat?.name || id, exclude: true });
    }
    for (const type of excludeTypes) {
      const opt = TYPE_OPTIONS.find((o) => o.value === type);
      tokens.push({
        key: "type",
        value: type,
        prefix: "-type:",
        text: opt ? t(opt.labelKey) : type,
        exclude: true,
      });
    }
    if (dateFromOverride && dateFromOverride === dateToOverride) {
      // One exact day — show the date once rather than as a range of itself.
      tokens.push({ key: "period", value: "day", prefix: "period:", text: formatDate(dateFromOverride) });
    } else if (dateFromOverride || dateToOverride) {
      const parts = [dateFromOverride && formatDate(dateFromOverride), dateToOverride && formatDate(dateToOverride)].filter(Boolean);
      tokens.push({ key: "period", value: "custom", prefix: "period:", text: parts.join(" — ") });
    } else if (periodFilter !== "all") {
      const p = PERIOD_OPTIONS.find((o) => o.value === periodFilter);
      tokens.push({
        key: "period",
        value: periodFilter,
        prefix: "period:",
        text: p ? t(p.labelKey) : periodFilter,
      });
    }
    if (search) {
      tokens.push({ key: "search", value: search, prefix: "", text: search });
    }
    return tokens;
  }, [accountFilter, categoryFilters, tagFilters, typeFilters, potFilter, periodFilter, dateFromOverride, dateToOverride, excludeCategories, excludeTypes, search, accounts, categories, tags, pots, t, formatDate]);

  const suggestions = useMemo(() => {
    const raw = inputValue.trim();
    const exclude = raw.startsWith("-");
    const body = (exclude ? raw.slice(1) : raw).toLowerCase();
    const keys: readonly string[] = exclude ? EXCLUDE_KEYS : FILTER_KEYS;
    const prefix = exclude ? "-" : "";
    const describeKey = (k: string) =>
      t(exclude ? "tx.search.excludeBy" : "tx.search.filterBy", {
        what: FILTER_KEY_LABELS[k] ? t(FILTER_KEY_LABELS[k]) : k,
      });

    if (!body) {
      return keys.map((k) => ({
        type: "key" as const,
        key: k,
        exclude,
        label: `${prefix}${k}:`,
        description: describeKey(k),
      }));
    }

    const colonIdx = body.indexOf(":");
    if (colonIdx !== -1) {
      const key = body.slice(0, colonIdx);
      const query = body.slice(colonIdx + 1);
      if (keys.includes(key)) {
        let options: { value: string; label: string }[] = [];
        if (key === "account") {
          options = accounts.map((a) => ({ value: a.id, label: a.name }));
        } else if (key === "category") {
          options = categories.map((c) => ({ value: c.id, label: c.name }));
        } else if (key === "tag") {
          options = tags.map((tg) => ({ value: tg.id, label: tg.name }));
        } else if (key === "type") {
          options = TYPE_OPTIONS.filter((o) => distinctTypes.includes(o.value)).map((o) => ({
            value: o.value,
            label: t(o.labelKey),
          }));
        } else if (key === "period") {
          // A date typed after `period:` filters to that one day. It is offered
          // first so Enter picks it, and raw (unlowercased) so nothing is lost.
          const day = parseDayInput(raw.slice(raw.indexOf(":") + 1));
          if (day) {
            return [
              {
                type: "value" as const,
                key: "day",
                value: day,
                exclude: false,
                label: `${prefix}period:${formatDate(day)}`,
                description: t("tx.search.exactDay"),
              },
            ];
          }
          options = PERIOD_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }));
        } else if (key === "pot") {
          options = pots.map((p) => ({ value: p.id, label: p.name }));
        }
        return options
          .filter((o) => !query || o.label.toLowerCase().includes(query))
          .map((o) => ({
            type: "value" as const,
            key,
            value: o.value,
            exclude,
            label: `${prefix}${key}:${o.label}`,
            description: "",
          }));
      }
    }

    const keyMatches = keys
      .filter((k) => k.startsWith(body))
      .map((k) => ({
        type: "key" as const,
        key: k,
        exclude,
        label: `${prefix}${k}:`,
        description: describeKey(k),
      }));

    // Free-text search only applies to inclusive input.
    return exclude
      ? keyMatches
      : [
          ...keyMatches,
          {
            type: "search" as const,
            key: "search",
            exclude,
            label: raw,
            description: describeSearch(i18n, raw, financialMonthStartDay),
            value: raw,
          },
        ];
  }, [inputValue, accounts, categories, tags, pots, distinctTypes, financialMonthStartDay, i18n, t, formatDate]);

  const handleSuggestionSelect = (suggestion: (typeof suggestions)[number]) => {
    if (suggestion.type === "key") {
      setInputValue(`${suggestion.exclude ? "-" : ""}${suggestion.key}:`);
      inputRef.current?.focus();
      return;
    }
    if (suggestion.type === "value" && "value" in suggestion) {
      if (suggestion.exclude) onApplyExclude(suggestion.key as ExcludeKey, suggestion.value!);
      else onApply(suggestion.key, suggestion.value!);
    } else if (suggestion.type === "search") {
      onApply("search", inputValue.trim());
    }
    setInputValue("");
    setShowSuggestions(false);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Backspace" && inputValue === "" && activeTokens.length > 0) {
      const lastToken = activeTokens[activeTokens.length - 1];
      if (lastToken.exclude) onRemoveExclude(lastToken.key as ExcludeKey, lastToken.value);
      else onRemove(lastToken.key, lastToken.value);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (showSuggestions && suggestions.length > 0) {
        handleSuggestionSelect(suggestions[selectedSuggestion]);
      } else if (inputValue.trim()) {
        onApply("search", inputValue.trim());
        setInputValue("");
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedSuggestion((s) => Math.min(s + 1, suggestions.length - 1));
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedSuggestion((s) => Math.max(s - 1, 0));
    }
    if (e.key === "Escape") {
      setShowSuggestions(false);
    }
  };

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (
        suggestionsRef.current &&
        !suggestionsRef.current.contains(e.target as Node) &&
        inputRef.current &&
        !inputRef.current.contains(e.target as Node)
      ) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, []);

  return (
    <div className="relative">
      <div
        className="flex items-center gap-1.5 flex-wrap rounded-md border bg-background px-3 py-1.5 ring-offset-background focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 min-h-[40px] cursor-text"
        onClick={() => inputRef.current?.focus()}
      >
        <Search className="h-4 w-4 text-muted-foreground shrink-0" />
        {activeTokens.map((token) => (
          <Badge
            key={`${token.prefix}${token.value}`}
            variant="secondary"
            className="gap-1 pl-2 pr-1 py-0.5 text-xs font-mono shrink-0"
          >
            <span className={token.exclude ? "text-destructive" : "text-muted-foreground"}>{token.prefix}</span>
            <span>{token.text}</span>
            <button
              className="ml-0.5 rounded-sm hover:bg-muted-foreground/20 p-0.5"
              onClick={(e) => {
                e.stopPropagation();
                if (token.exclude) onRemoveExclude(token.key as ExcludeKey, token.value);
                else onRemove(token.key, token.value);
              }}
            >
              <X className="h-3 w-3" />
            </button>
          </Badge>
        ))}
        <input
          ref={inputRef}
          type="text"
          maxLength={MAX_SEARCH_LENGTH}
          className="flex-1 min-w-[120px] bg-transparent text-sm max-md:text-base outline-none placeholder:text-muted-foreground"
          placeholder={
            activeTokens.length > 0
              ? t("tx.search.addFilter")
              : compact
                ? t("tx.search.placeholderShort")
                : t("tx.search.placeholder")
          }
          value={inputValue}
          onChange={(e) => {
            setInputValue(e.target.value);
            setShowSuggestions(true);
            setSelectedSuggestion(0);
          }}
          onFocus={() => setShowSuggestions(true)}
          onKeyDown={handleInputKeyDown}
        />
        {activeTokens.length > 0 && (
          <button
            className="text-muted-foreground hover:text-foreground transition-colors shrink-0"
            onClick={(e) => {
              e.stopPropagation();
              onClearAll();
            }}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {showSuggestions && suggestions.length > 0 && (
        <div
          ref={suggestionsRef}
          className="absolute z-50 mt-1 w-full glass-pop rounded-md border overflow-hidden"
        >
          <div className="max-h-64 overflow-y-auto p-1">
            {suggestions.map((s, i) => (
              <button
                key={`${s.key}-${s.label}`}
                className={`w-full flex items-center justify-between rounded-sm px-3 py-2 text-sm transition-colors ${
                  i === selectedSuggestion ? "bg-accent text-accent-foreground" : "hover:bg-accent/50"
                }`}
                onMouseEnter={() => setSelectedSuggestion(i)}
                onClick={() => handleSuggestionSelect(s)}
              >
                <span className="font-mono">
                  {s.type === "search" ? (
                    <span className="flex items-center gap-2">
                      <Search className="h-3 w-3 text-muted-foreground" />
                      {s.label}
                    </span>
                  ) : (
                    s.label
                  )}
                </span>
                {s.description && (
                  <span className="text-xs text-muted-foreground">{s.description}</span>
                )}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
