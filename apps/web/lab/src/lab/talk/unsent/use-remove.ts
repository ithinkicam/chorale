import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Refused, talkingSingers, type Unsent } from "../../live-adapter";
import { unattended } from "../delivery";
import { mac } from "../mac";

type Listing = { unsent: Unsent[] };

export const removeTrouble = (error: Error) =>
  error instanceof Refused && error.status === 409 ? "That message has gone, or is on its way." : "Not confirmed. Check the list before trying again.";

/** Takes one message off the Mac's list by its ID. Nothing here can send it. */
export function useRemove() {
  const client = useQueryClient();
  return useMutation({
    ...unattended,
    mutationFn: (id: string) => mac.remove(id),
    async onSuccess(_, id) {
      // A look asked for before Cami acted would put the message back, so it is dropped.
      await client.cancelQueries({ queryKey: talkingSingers });
      const { error, dataUpdatedAt } = client.getQueryState(talkingSingers) ?? {};
      // Changing a refused list would show it again.
      if (error instanceof Refused) return;
      client.setQueryData<Listing>(talkingSingers, (was) => was && {
        ...was,
        unsent: was.unsent.map((one) => ({ ...one, items: one.items.filter((item) => item.id !== id) })).filter(({ items }) => items.length),
      }, { updatedAt: dataUpdatedAt });
    },
    onSettled: () => void client.invalidateQueries({ queryKey: talkingSingers }),
  });
}
