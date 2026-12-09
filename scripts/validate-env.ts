import { loadEnvConfig } from "@next/env";
import { env } from "../src/lib/env";

loadEnvConfig(process.cwd());
env();
