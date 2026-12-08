/** @type {import("next").NextConfig} */
const config = {
  poweredByHeader: false,
  serverExternalPackages: ["bullmq", "ioredis", "postgres", "playwright-core"],
};

export default config;
