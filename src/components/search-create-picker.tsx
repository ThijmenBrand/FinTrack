"use client";

import { useCallback, useId, useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Check, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/translate";

export interface PickerItem {
  id: string;
  name: string;
  /** Indent level in the list. 0 (or absent) is a top-level row. */
  depth?: number;
  /** The top-level row this one sits under. Widens the search to the parent's
   *  name, and labels the row when that parent is filtered out from above it. */
  group?: { id: string; name: string };
  /** Heading for the band this row belongs to. Consecutive rows sharing one
   *  become a labelled group; leave it off and the list stays a flat run. */
  section?: string;
}

/** One activatable line in the popover: a match, the create row, or clear. */
interface Option {
  key: string;
  label: ReactNode;
  onSelect: () => void;
  selected?: boolean;
  muted?: boolean;
  disabled?: boolean;
  /** Pixels of left padding, for a row nested under another. */
  indent?: number;
  /** Carried from the item, so the render can band the flat list. */
  section?: string;
}

/**
 * A create row beyond the main one — e.g. "add it to this pot only". Built
 * from the typed text by the caller, which also does the selecting: return
 * true once done to close the popover, false to leave it open.
 */
export interface ExtraCreate {
  key: string;
  label: ReactNode;
  onCreate: () => boolean | Promise<boolean>;
}

interface SearchCreatePickerProps<T extends PickerItem> {
  items: T[];
  /** Currently selected id, if any — drives the check/highlight. */
  value: string | null;
  onSelect: (id: string) => void;
  /**
   * Multi-select: every id in here is ticked, `onSelect` toggles rather than
   * replaces, and the popover stays open so several can be picked in one go.
   * Leave it off for the single-answer case `value` covers.
   */
  selectedIds?: string[];
  /** Omit to drop the create-on-the-fly row. Gives the new item's id, either
   *  straight away (optimistic create) or once the request resolves. */
  onCreate?: (name: string) => string | null | Promise<string | null>;
  creating?: boolean;
  /**
   * More create rows, from the trimmed search text (maybe empty). With text
   * they follow the matches like the main create row; without, they are
   * suggestions and lead the list, where they're seen.
   */
  extraCreates?: (name: string) => ExtraCreate[];
  /** Omit to drop the "clear selection" row. */
  onClear?: () => void;
  /** Offer the clear row with nothing selected too — for an action-style
   *  trigger ("set category") where clearing is a choice, not an undo. */
  clearWhenEmpty?: boolean;
  /** The closed state — rendered inside the trigger. Unused when `inline`. */
  trigger?: ReactNode;
  /** Render the search and list in place, no popover — for a bottom sheet,
   *  where a popover over a phone keyboard has nowhere to go. Rows grow to
   *  finger size and the search doesn't grab focus (and the keyboard).
   *  "compact" is the same thing for a mouse: the popover's own row size and
   *  focus, for a caller that already is a popover. */
  inline?: boolean | "compact";
  labels: {
    search: MessageKey;
    empty: MessageKey;
    /** Takes a {name} var. Required for the create row to appear. */
    create?: MessageKey;
    clear?: MessageKey;
  };
  /** Swatch or icon shown before each item's name. */
  renderLeading?: (item: T) => ReactNode;
  align?: "start" | "end";
}

/**
 * Type-to-filter list with an optional create-on-the-fly row, used wherever a
 * plain `Select` would make the user scroll a list they could describe in
 * three keystrokes.
 *
 * The whole popover is one flat `Option[]` — matches, then create, then clear —
 * so arrow keys, Enter and `aria-activedescendant` need no special cases, and
 * the combobox keeps the keyboard behaviour a `Select` has. Sections are a
 * render-time banding of that same flat list, never a second index.
 */
export function SearchCreatePicker<T extends PickerItem>({
  items,
  value,
  onSelect,
  selectedIds,
  onCreate,
  creating = false,
  extraCreates,
  onClear,
  clearWhenEmpty = false,
  trigger,
  labels,
  renderLeading,
  align = "start",
  inline = false,
}: SearchCreatePickerProps<T>) {
  const { t } = useI18n();
  const listId = useId();
  const touch = inline === true;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // null until arrow keys, typing or a hover move it: then the list starts on
  // the current answer (see `active` below).
  const [picked, setActive] = useState<number | null>(null);

  const name = query.trim();
  const q = name.toLowerCase();
  // No truncation: the list scrolls instead, so "not in the first five" never
  // reads as "doesn't exist". A nested row also matches on the name of the
  // group it sits under, so searching a parent keeps its children in view.
  const matches = items.filter(
    (item) =>
      item.name.toLowerCase().includes(q) ||
      !!item.group?.name.toLowerCase().includes(q),
  );
  // Every row still on screen, so a nested one can tell whether the row it
  // hangs under is above it — when it isn't, it says where it came from
  // instead of hanging off nothing.
  const visibleIds = new Set(matches.map((item) => item.id));
  const canCreate =
    !!onCreate &&
    !!labels.create &&
    name.length > 0 &&
    // Only a top-level row can collide: what gets created is a top-level thing,
    // so a nested "Fuel" under Transport must not hide "Create category Fuel".
    !items.some((item) => !item.group && item.name.toLowerCase() === q);

  const multi = !!selectedIds;
  const isSelected = (id: string) => (selectedIds ? selectedIds.includes(id) : id === value);

  const close = () => {
    setOpen(false);
    setQuery("");
    setActive(null);
  };

  /** What a pick does: close on a single answer, stay open for another one
   *  while multi-selecting — the point there is to pick several. */
  const afterPick = () => {
    if (!multi) {
      close();
      return;
    }
    setQuery("");
    setActive(null);
  };

  const handleCreate = async () => {
    if (!onCreate) return;
    // A create that hands back no id leaves the popover open with the text
    // intact, so the user can retry or pick an existing entry instead of losing
    // what they typed. An optimistic create returns its id here and closes now.
    const created = await onCreate(name);
    if (created) {
      onSelect(created);
      afterPick();
    }
  };

  const [extraBusy, setExtraBusy] = useState<string | null>(null);
  const extraOptions: Option[] = (extraCreates?.(name) ?? []).map((extra) => ({
    key: `__extra_${extra.key}__`,
    label: (
      <>
        <Plus className="h-3.5 w-3.5 shrink-0" />
        {extra.label}
      </>
    ),
    disabled: creating || extraBusy !== null,
    onSelect: async () => {
      setExtraBusy(extra.key);
      try {
        if (await extra.onCreate()) close();
      } finally {
        setExtraBusy(null);
      }
    },
  }));

  const options: Option[] = [
    ...(name ? [] : extraOptions),
    ...matches.map((item) => ({
      key: item.id,
      label: (
        <>
          {renderLeading?.(item)}
          <span className="truncate">{item.name}</span>
          {/* Always announced, so a nested option never reads as a bare word;
              only shown once the row it hangs under has been filtered away. */}
          {item.group && (
            <span
              className={
                visibleIds.has(item.group.id)
                  ? "sr-only"
                  : "ml-auto shrink-0 truncate pl-2 text-xs text-muted-foreground"
              }
            >
              {item.group.name}
            </span>
          )}
        </>
      ),
      // Inline, depth 1 lands the dot under its category's name, past the
      // 28px icon and the row's gap.
      indent: item.depth ? (touch ? 12 + item.depth * 40 : 8 + item.depth * 14) : undefined,
      section: item.section,
      selected: isSelected(item.id),
      // Inline, a create is on its way to being the answer: a second pick
      // would race it, and the new item's own row may not exist yet.
      disabled: !!inline && (creating || extraBusy !== null),
      onSelect: () => {
        onSelect(item.id);
        afterPick();
      },
    })),
    ...(canCreate
      ? [
          {
            key: "__create__",
            label: (
              <>
                <Plus className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{t(labels.create!, { name })}</span>
              </>
            ),
            disabled: creating || extraBusy !== null,
            onSelect: handleCreate,
          },
        ]
      : []),
    ...(name ? extraOptions : []),
    ...(onClear && (value || clearWhenEmpty) && labels.clear
      ? [
          {
            key: "__clear__",
            label: <span className="truncate">{t(labels.clear)}</span>,
            muted: true,
            onSelect: () => {
              onClear();
              close();
            },
          },
        ]
      : []),
  ];

  // Consecutive options sharing a section become one labelled band. The flat
  // index rides along, so arrow keys, Enter and aria-activedescendant never
  // learn that the list has bands at all.
  const bands: { key: string; section?: string; from: number; options: Option[] }[] = [];
  for (const [i, option] of options.entries()) {
    const last = bands.at(-1);
    if (last && last.section === option.section) last.options.push(option);
    else bands.push({ key: option.key, section: option.section, from: i, options: [option] });
  }
  // A search can filter one band away entirely, leaving a heading over what is
  // now the whole list — the same nothing-to-separate case the caller already
  // avoids for the unfiltered list. Drop the lone heading.
  const sectioned = bands.filter((band) => band.section);
  if (sectioned.length === 1) sectioned[0].section = undefined;

  // Start on the current answer: with every category listed, the selected one
  // is often below the fold. Derived, not stored on open, so rows that load
  // after it (an inline sheet's sub-lines) can't shift it onto a neighbour.
  const active = picked ?? Math.max(0, options.findIndex((option) => option.selected));

  // Keyboard travel crosses a list longer than its box. Landing on the first
  // row of a band scrolls its heading in too, so you can always see which half
  // you are looking at; "nearest" is a no-op while the target is on screen.
  // Memoised so it only runs when the active row moves (or rows load in above
  // it), not on every render: inline, typing in a field beside the list would
  // otherwise keep pulling the scroll back here.
  const activeKey = options[active]?.key;
  const scrollToActive = useCallback(
    (el: HTMLButtonElement | null) => {
      const heading = el?.previousElementSibling;
      if (heading?.tagName === "P") heading.scrollIntoView({ block: "nearest" });
      el?.scrollIntoView({ block: "nearest" });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new identity is what re-runs the ref
    [activeKey, items.length],
  );

  const move = (delta: number) => {
    if (options.length === 0) return;
    setActive((active + delta + options.length) % options.length);
  };

  const search = (
    <Input
      role="combobox"
      aria-expanded
      aria-controls={listId}
      aria-activedescendant={options[active] ? `${listId}-${options[active].key}` : undefined}
      value={query}
      onChange={(e) => {
        setQuery(e.target.value);
        setActive(0);
      }}
      placeholder={t(labels.search)}
      autoFocus={!touch}
      // 16px on touch: iOS zooms the page into any smaller focused input.
      className={touch ? "h-11 text-base" : "h-8 text-xs"}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          // The popover closes itself; stop the key reaching a dialog behind it.
          e.stopPropagation();
          return;
        }
        if (e.key === "ArrowDown") {
          e.preventDefault();
          move(1);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          move(-1);
        } else if (e.key === "Enter") {
          e.preventDefault();
          // A repeat is the Enter that opened the popover, still held down.
          if (e.repeat) return;
          const option = options[active];
          if (option && !option.disabled) option.onSelect();
        }
      }}
    />
  );

  const list = (
    <div
      id={listId}
      role="listbox"
      aria-multiselectable={multi || undefined}
      className={cn("mt-1 overflow-y-auto overscroll-contain", touch ? "max-h-[50dvh]" : "max-h-64")}
    >
      {bands.map((band, b) => (
        <div
          key={band.key}
          // `presentation` when unlabelled: a listbox owns its options
          // directly, and a plain div between the two hides them from it.
          role={band.section ? "group" : "presentation"}
          aria-label={band.section}
        >
          {band.section && (
            // A rule, not a ribbon: the hairline only appears where two
            // bands meet, so the first heading sits flush with the search
            // box instead of under a line that separates nothing.
            <p
              className={cn(
                "px-2 pb-1 text-[11px] font-medium text-muted-foreground",
                touch && "px-3 text-xs",
                b === 0 ? "pt-1.5" : "mt-1 border-t pt-2",
              )}
            >
              {band.section}
            </p>
          )}
          {band.options.map((option, j) => {
            const i = band.from + j;
            return (
              <button
                key={option.key}
                id={`${listId}-${option.key}`}
                type="button"
                role="option"
                aria-selected={!!option.selected}
                disabled={option.disabled}
                onClick={option.onSelect}
                onMouseEnter={() => setActive(i)}
                ref={i === active ? scrollToActive : null}
                style={option.indent ? { paddingLeft: option.indent } : undefined}
                className={cn(
                  "flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm disabled:opacity-50",
                  touch && "min-h-11 gap-3 rounded-md px-3 text-[15px] active:bg-accent",
                  // On a phone a tap fires mouseenter too, so the highlight
                  // would only ever trail the finger; the check says it instead.
                  i === active && !touch && "bg-accent",
                  option.selected && "font-medium",
                  option.muted && "text-muted-foreground",
                )}
              >
                {option.label}
                {(inline || multi) && option.selected && (
                  <Check className="ml-auto h-4 w-4 shrink-0 text-primary" aria-hidden />
                )}
              </button>
            );
          })}
        </div>
      ))}

      {options.length === 0 && (
        <p className="px-2 py-1.5 text-xs text-muted-foreground">
          {t(labels.empty)}
        </p>
      )}
    </div>
  );

  if (inline) {
    return (
      <div className={cn("flex min-h-0 flex-col", touch && "gap-2")}>
        {search}
        {list}
      </div>
    );
  }

  return (
    <Popover
      // modal: inside a dialog, react-remove-scroll cancels wheel events over
      // portaled content, so the list below only scrolls by dragging its bar.
      // A modal popover brings its own scroll lock and takes the wheel back.
      modal
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setQuery("");
          setActive(null);
          setOpen(true);
        } else {
          close();
        }
      }}
    >
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        className="w-(--radix-popover-trigger-width) min-w-64 p-1"
        align={align}
      >
        {search}
        {list}
      </PopoverContent>
    </Popover>
  );
}
