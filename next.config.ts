import type { NextConfig } from "next";
import { PASSWORD_RESET_PATH } from "./utils/password-reset";



const nextConfig: NextConfig = {
  allowedDevOrigins: ["192.168.254.102"],
  images: {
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
      {
        source: "/cafes/mimoosa-cat-cafe-surigao-city-surigao-del-norte",
        destination: "/cafes/mimosa-cat-cafe-surigao-city-surigao-del-norte",
        statusCode: 301,
      },
      {
        source: "/cafes/mimoosa-cat-cafe-surigao-city-surigao-del-norte/menu",
        destination: "/cafes/mimosa-cat-cafe-surigao-city-surigao-del-norte/menu",
        statusCode: 301,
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