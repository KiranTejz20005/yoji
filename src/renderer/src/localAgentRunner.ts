// Answers chat replies with this computer's own coding agent (Claude Code, OpenCode). A deployment can't reach a program
// on this Mac or PC, so a chat set to a local agent queues a run (convex/localAgent.ts); this window, while yoji is open,
// claims it, has the main process run the agent once (src/main/localAgents.ts) and writes the answer back.
import { useEffect, useRef } from 'react';
import { localClaim, localFail, localFinish, useLocalRuns } from '../../shared/agentClient';
import { useAgentConn } from './data';
import { bridge } from './platform';

export function useLocalAgentRunner(): void {
  const conn = useAgentConn(), runs = useLocalRuns(conn), seen = useRef(new Set<string>());
  useEffect(() => {
    if (!conn || !runs) return;
    for (const run of runs) {
      if (seen.current.has(run._id)) continue;
      seen.current.add(run._id);
      void (async () => {
        try {
          if (!(await localClaim(conn, run._id))) return;
          const r = await bridge.runLocalAgent({ agent: run.agent, model: run.model, prompt: run.prompt });
          if (r.ok) await localFinish(conn, run._id, r.text);
          else await localFail(conn, run._id, r.error);
        } catch (e) {
          await localFail(conn, run._id, e instanceof Error ? e.message : 'The agent couldn’t run.').catch(() => undefined);
        }
      })();
    }
  }, [conn, runs]);
}
