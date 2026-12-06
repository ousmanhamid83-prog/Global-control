import { createFileRoute } from "@tanstack/react-router";
import { dateArchive } from "@/lib/vigilair/archive-date.server";

/** La vraie date de prise de l'archive Esri à un lieu et à un niveau de tuile (voir archive-date). */
export const Route = createFileRoute("/api/imagerie-date")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const lat = Number(url.searchParams.get("lat"));
        const lon = Number(url.searchParams.get("lon"));
        const z = Math.trunc(Number(url.searchParams.get("z")));
        if (!Number.isFinite(lat) || !Number.isFinite(lon) || !(z >= 1 && z <= 19)) {
          return new Response(null, { status: 400 });
        }
        const archive = await dateArchive(lat, lon, z);
        return new Response(JSON.stringify({ archive }), {
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "public, max-age=3600",
          },
        });
      },
    },
  },
});
