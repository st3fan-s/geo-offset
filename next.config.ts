import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  serverExternalPackages: ["bullmq", "ioredis", "postgres", "playwright-core"],
};

export default config;
