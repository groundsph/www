import type { NextConfig } from "next";
import { PASSWORD_RESET_PATH } from "./utils/password-reset";



const nextConfig: NextConfig = {
  allowedDevOrigins: ["192.168.254.102"],
  images: {
    unoptimized: true,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
      {
        protocol: "https",
        hostname: "cdn.grounds.ph",
      }
    ]
  },
  async redirects() {
    return [
      {
        source: "/admin",
        destination: "/manage",
        permanent: true,
      },
      {
        source: "/admin/:path*",
        destination: "/manage/:path*",
        permanent: true,
      },
    ]
  },
  async headers() {
    return [
      {
        // Sends the origin only. "no-referrer" would also null the Origin of the
        // form's POST, which Better Auth rejects for a signed-in visitor.
        source: PASSWORD_RESET_PATH,
        headers: [{ key: "Referrer-Policy", value: "strict-origin" }],
      },
    ]
  },
  trailingSlash: false,
  experimental: {
    serverActions: {
      bodySizeLimit: "10mb",
    }
  }
};

export default nextConfig;