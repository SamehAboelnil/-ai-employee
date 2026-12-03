/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  transpilePackages: [],
  // Required for apps/portal/Dockerfile (standalone server.js).
  output: "standalone",
};

export default nextConfig;
