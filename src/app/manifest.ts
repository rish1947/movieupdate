import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Movie Booking Alerts",
    short_name: "Movie Alerts",
    description: "Know the moment advance booking opens for your movie, date and theater.",
    start_url: "/",
    display: "standalone",
    background_color: "#10121d",
    theme_color: "#10121d",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
