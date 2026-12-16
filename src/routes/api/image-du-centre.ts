import { createFileRoute } from "@tanstack/react-router";
import { serveTile } from "@/lib/vigilair/tile-proxy.server";

/**
 * Ce que serait l'image visible d'une tuile (sa source et l'heure de sa prise) : la veille du chef
 * la lit quand l'écran est en IR, où aucune tuile visible n'arrive (règle « Photo ≤ 60 min »).
 * Servie par le cache du poste comme les autres tuiles.
 */
export const Route = createFileRoute("/api/image-du-centre")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const [z, x, y] = ["z", "x", "y"].map((k) => Number(url.searchParams.get(k)));
        const entiers = [z, x, y].every((v) => Number.isInteger(v) && v! >= 0);
        if (!entiers || z! < 1 || z! > 9 || x! >= 2 ** z! || y! >= 2 ** z!) {
          return new Response(null, { status: 400 });
        }
        const r = await serveTile(z!, x!, y!, "vis");
        const via = r.headers.get("X-AfriControl-Tile");
        const corps = via ? { via, prise: r.headers.get("X-AfriControl-Sat") ?? "" } : null;
        return new Response(JSON.stringify(corps), {
          headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
        });
      },
    },
  },
});
