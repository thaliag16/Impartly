"use client";

// Whether this site may use the microphone yet (polish iteration 4): "granted", "denied",
// "prompt" (the browser will ask on the first Ask), or null while it is being read. A
// browser that cannot say (no Permissions API, or no "microphone" name in it) counts as
// "prompt", so the explanation shows rather than hides. Follows later changes, so the note
// goes as soon as the mic is allowed.
import { useEffect, useState } from "react";

export type MicPermission = "granted" | "denied" | "prompt";

export function useMicPermission(): MicPermission | null {
  const [permission, setPermission] = useState<MicPermission | null>(null);
  useEffect(() => {
    let status: PermissionStatus | null = null;
    let live = true;
    const read = () => {
      if (live && status) setPermission(status.state as MicPermission);
    };
    const query = navigator.permissions?.query({ name: "microphone" as PermissionName });
    if (!query) {
      void Promise.resolve().then(() => live && setPermission("prompt"));
    } else {
      query.then(
        (s) => {
          status = s;
          status.addEventListener("change", read);
          read();
        },
        () => live && setPermission("prompt"),
      );
    }
    return () => {
      live = false;
      status?.removeEventListener("change", read);
    };
  }, []);
  return permission;
}

/** What Ask says when the mic cannot be opened, by the browser's error name. */
export function micFailureNote(error: unknown): string {
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Impartly isn't allowed to use the microphone. Allow it for this site in your browser's settings, then tap Ask again.";
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "No microphone was found. Connect one, then tap Ask again.";
  }
  return "The microphone is not available. Check the browser's permission for this site.";
}
