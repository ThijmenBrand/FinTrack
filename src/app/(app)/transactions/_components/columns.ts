/**
 * Column widths of the desktop list, shared by its header, its rows, the
 * lines that fold out under them and the skeleton. The tables are
 * `table-fixed`, so the first row on screen sets the columns: with one source
 * for the widths, the separate tables of the "by pot" view line up.
 */
export const COL = {
  check: "w-9 pl-4 pr-0",
  // Narrow windows need the room for names; the detail dialog credits people.
  creator: "hidden w-11 px-2 xl:table-cell",
  date: "w-[104px] pl-4 pr-1",
  name: "px-2",
  account: "hidden w-40 px-2 2xl:table-cell",
  category: "w-[22%] px-2 lg:w-[27%]",
  amount: "w-[128px] px-2 text-right",
  menu: "w-12 pl-1 pr-3",
} as const;

export const LIST_TABLE = "min-w-[640px] table-fixed";
