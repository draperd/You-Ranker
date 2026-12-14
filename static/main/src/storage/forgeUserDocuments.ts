// The user document in Forge KVS, through the app's one resolver pair
// (src/userDocuments.ts: getUserDocument and putUserDocument, decision
// D4 = b). The resolver keys it by the caller's accountId, which Forge puts
// in the resolver context, so nothing here names the user. This module talks
// to the resolver only through `invoke`; it must never import the backend.
import type { Invoke } from "../forge";
import type { UserDocument, UserDocumentBackend } from "./userDocument";

export const GET_USER_DOCUMENT = "getUserDocument";
export const PUT_USER_DOCUMENT = "putUserDocument";

/**
 * A UserDocumentBackend over the resolver. `load` answers whatever is stored
 * (or undefined for a malformed answer; parseUserDocument heals both), and
 * errors from either call propagate, so a failed save leaves the cached
 * document unchanged.
 */
export function createInvokeUserDocumentBackend(
  invoke: Invoke
): UserDocumentBackend {
  return {
    async load() {
      const answer: unknown = await invoke<unknown>(GET_USER_DOCUMENT);
      if (
        typeof answer !== "object" ||
        answer === null ||
        !("document" in answer)
      ) {
        return undefined;
      }
      return answer.document;
    },
    async save(doc: UserDocument) {
      await invoke(PUT_USER_DOCUMENT, { document: doc });
    },
  };
}
