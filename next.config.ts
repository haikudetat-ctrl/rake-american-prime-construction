import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async redirects() {
    // Keep these public QR addresses forever; only edit destinations.
    const placements = ["business-card", "hanger", "sign", "dumpster", "truck"];
    const brands = [
      { host: "dropwisedumpsters.com", brand: "dropwise", destination: "https://www.apconstructionnj.com/request/dumpster" },
      { host: "authorityroofingnj.com", brand: "authority", destination: "https://authorityroofingnj.com/" },
    ];
    return brands.flatMap(({ host, brand, destination }) =>
      placements.map((placement) => ({
        source: `/qr/${placement}`,
        has: [{ type: "host" as const, value: `(www\\.)?${host.replaceAll(".", "\\.")}` }],
        destination: `${destination}?utm_source=qr&utm_medium=offline&utm_campaign=${brand}&utm_content=${placement}`,
        permanent: false,
      })),
    );
  },
  experimental: {
    serverActions: {
      // Scale-ticket photos are shrunk on the phone before upload (to well
      // under 1 MB); this is headroom for a phone where that step fails.
      bodySizeLimit: "4mb",
    },
  },
};

export default nextConfig;
