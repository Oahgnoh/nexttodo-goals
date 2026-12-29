import type { Context } from "@nexttodo/plugin";

// Only the appearance fields supported by API 1.2. No account or task access.
export type Appearance = Pick<Context, "language" | "layout"> & {
  theme: Pick<Context["theme"], "base" | "dark">;
};

export interface PageHost {
  readonly context: Appearance;
  on(event: "context", listener: (context: Appearance) => void): () => void;
}

export function watchAppearance(render: (appearance: Appearance) => void, host: PageHost = nt) {
  const update = ({ language, layout, theme }: Appearance) => {
    render({ language, layout, theme: { base: theme.base, dark: theme.dark } });
  };
  update(host.context);
  return host.on("context", update);
}
