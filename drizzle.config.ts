import type { Config } from "drizzle-kit";
import { databasePath } from "./src/db/path";

const config: Config = {
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  dialect: "sqlite",
  dbCredentials: {
    url: `file:${databasePath()}`,
  },
};

export default config;
