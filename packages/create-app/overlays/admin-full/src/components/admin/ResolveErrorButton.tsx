"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui";
import { api } from "@/trpc/client";

/**
 * The Errors page's one button: mark a row resolved.
 *
 * The page is a server component, so the list is whatever the server rendered;
 * after the mutation lands, `router.refresh()` asks it to render again and the
 * row comes back with its "Resolved" badge and date. No optimistic copy of the
 * row here: the server's answer arrives in one round trip, and the one thing
 * worse than a short wait is a row showing resolved when the server refused.
 *
 * `id` is a string of digits rather than the bigint the table holds, for the
 * trip from server component to client prop; the procedure converts it back.
 */
export function ResolveErrorButton({ id, label }: { readonly id: string; readonly label: string }) {
  const router = useRouter();
  const [failure, setFailure] = useState<string | null>(null);

  const resolve = api.admin.resolveError.useMutation({
    onMutate: () => setFailure(null),
    onSuccess: () => router.refresh(),
    onError: (error) => setFailure(error.message),
  });

  return (
    <div className="flex flex-col items-start gap-1">
      <Button
        variant="secondary"
        disabled={resolve.isPending}
        onClick={() => resolve.mutate({ id })}
        aria-label={`Mark resolved: ${label}`}
      >
        {resolve.isPending ? "Resolving…" : "Resolve"}
      </Button>
      {failure && (
        <span role="alert" className="text-xs text-danger">
          {failure}
        </span>
      )}
    </div>
  );
}
