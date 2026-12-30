import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Refused, useSteady } from "../../live-adapter";
import { statusOf, unattended } from "../../talk/delivery";
import { changeBeside, readBeside } from "../../talk/mac";
import { edits, keepEdit, say, shut, wearPicture } from "./edits";
import { meFrom, profileOf, sameWords, type Edit, type Me } from "./profile";

const me = ["me"], saving = ["me", "save"];

/** True when the saved copy is newer than the one these edits began from. */
export const isStale = (edit: Edit | null, saved?: Me) => !!edit && !!saved && edit.version !== saved.version;

const asked = {
  ...unattended,
  queryKey: me,
  queryFn: async ({ signal }: { signal: AbortSignal }) => {
    const saved = meFrom(await readBeside("cami", {}, signal));
    // A save has answered since, so this may be from before it.
    signal.throwIfAborted();
    shut(false);
    wearPicture(saved.fields.picture);
    // The save may have worked even though its answer was lost.
    const { edit } = edits();
    if (edit && isStale(edit, saved) && sameWords(edit.fields, saved.fields)) keepEdit(null, "Saved.");
    return saved;
  },
  gcTime: 0,
};

export function useMe() {
  const query = useQuery(asked);
  return { ...useSteady(query), looking: query.isFetching, look: () => void query.refetch() };
}

/** Keeps her picture current where the app shows her. Once refused, coming back to the page doesn't ask again. */
export const useFreshPicture = () => void useQuery({ ...asked, select: () => null, refetchOnWindowFocus: ({ state }) => !(state.error instanceof Refused) });

/** Sends the edits once. The page may be left meanwhile: what came of it is kept beside the edits. */
export function useSaveMe() {
  const client = useQueryClient();
  const { mutate } = useMutation({
    ...unattended,
    mutationKey: saving,
    mutationFn: async ({ version, fields }: Edit) => meFrom(await changeBeside("cami", { version, profile: profileOf(fields) })),
    onMutate: () => say("Saving…"),
    async onSuccess(saved, sent) {
      // A read that began before this may bring the old copy back.
      await client.cancelQueries({ queryKey: me });
      if (client.getQueryState(me) && !edits().shut) client.setQueryData(me, saved);
      wearPicture(saved.fields.picture);
      // Edits changed from another tab meanwhile are still unsaved.
      if (JSON.stringify(edits().edit) === JSON.stringify(sent)) keepEdit(null, "Saved.");
      else say("");
    },
    async onError(error) {
      const status = statusOf(error);
      if (status === 409) await client.refetchQueries({ queryKey: me });
      const { edit } = edits();
      if (!edit) return void (edits().said === "Saving…" && say(""));
      if (isStale(edit, client.getQueryData<Me>(me))) return say("");
      say(status !== 409 && status >= 400 && status < 500
        ? `Not saved (${status}). Your edits are still here.`
        : "Save not confirmed. Your edits are still here, so you can try again.");
    },
  });
  return { save: mutate, saving: useIsMutating({ mutationKey: saving }) > 0 };
}
