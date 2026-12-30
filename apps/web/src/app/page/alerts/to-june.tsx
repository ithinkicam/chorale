import { useEffect, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { askSingers, trouble } from "../../live-adapter";
import { unattended } from "../../talk/delivery";

/** An alert about June names no address. The Mac is asked once, now, as June may have moved since the last list. */
export function ToJune({ profile, children }: { profile?: true; children: ReactNode }) {
  const navigate = useNavigate(), state = useRouterState({ select: ({ location }) => location.state });
  const { data, error } = useQuery({
    ...unattended, queryKey: ["june"], gcTime: 0, staleTime: Infinity, refetchOnMount: "always",
    queryFn: async ({ signal }) => ({ address: (await askSingers(signal)).agents.find(({ june }) => june)?.address }),
  });
  const address = data?.address;
  useEffect(() => {
    if (address) void navigate({ to: "/", search: { agent: address, profile }, replace: true, state });
  }, [address]);
  const said = error ? trouble(error) : data ? "The Mac can’t find June’s conversation right now." : "Opening June’s conversation…";
  return (
    <>
      <p role="status" className="shrink-0 p-3">{said}</p>
      {(error || (data && !address)) && children}
    </>
  );
}
