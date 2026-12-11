import { useEffect, useRef, useState } from "react";
import { t } from "../i18n/t.ts";

/**
 * A mermaid block drawn as a diagram. The renderer is fetched when the first diagram shows;
 * a diagram that cannot be drawn, or a renderer that cannot be fetched, shows its source.
 */
export function Diagram(props: { source: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const source = props.source.trim();
  useEffect(() => {
    let gone = false;
    let stop: (() => void) | undefined;
    import("./diagramEngine.ts")
      .then((engine) => {
        if (gone || !host.current) return;
        stop = engine.drawDiagram(host.current, source, (drawn) => {
          if (!gone) setFailed(!drawn);
        });
      })
      .catch(() => {
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
      stop?.();
    };
  }, [source]);
  return (
    <div className="diagram">
      <div ref={host} hidden={failed} />
      {failed && (
        <>
          <p className="text-muted-foreground text-[12px]">{t("diagram.failed")}</p>
          <pre>
            <code>{source}</code>
          </pre>
        </>
      )}
    </div>
  );
}
