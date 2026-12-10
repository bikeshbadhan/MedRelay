export { Workspace } from "./workspace.mjs";

export default {
  async fetch(request, env) {
    try {
      const url = new URL(request.url);
      if (!url.pathname.startsWith("/api/") && url.pathname !== "/healthz")
        return await env.ASSETS.fetch(request);
      if (
        [
          [env.MEDRELAY_ADMIN_KEY, 24],
          [env.SESSION_SECRET, 32],
        ].some(
          ([value, minimum]) =>
            !value ||
            value.trim().length < minimum ||
            /^(change-me|replace-with)/i.test(value.trim()),
        )
      )
        return new Response("Configure workspace secrets.", { status: 503 });
      const simulation =
        url.pathname !== "/healthz" &&
        !url.pathname.startsWith("/api/auth/") &&
        url.searchParams.get("workspace") === "simulation";
      return await env.WORKSPACE.getByName(
        simulation ? "simulation" : "operations",
      ).fetch(request);
    } catch {
      return Response.json(
        { error: "Workspace service unavailable." },
        {
          status: 503,
          headers: {
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
          },
        },
      );
    }
  },
};
