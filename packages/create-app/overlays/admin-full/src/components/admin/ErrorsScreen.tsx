"use client";

import { useState } from "react";
import { ErrorDetail, ErrorList, type ErrorRowView, type ErrorStatus } from "__SCOPE__/observability/admin";
import { api } from "@/trpc/client";
import { Card, Notice } from "@/components/ui";

/**
 * The Errors page, wired to the database through tRPC — `@adminigloo/observability/admin`'s
 * `ErrorList` and `ErrorDetail` over `admin.recentErrors` / `admin.setErrorResolved`.
 *
 * Both package components are data-less: this file is the whole of what
 * fetches, holds the selection and runs Resolve/Reopen. `admin.recentErrors`
 * already selects every column `ErrorDetail` wants (including `stack` and
 * `context`), so opening a row needs no second round trip — the detail panel
 * reads the same row the list already has.
 */
export interface ErrorsScreenProps {
  /** Resolved on the server from `staff.audit.view`. Presentation only — `setErrorResolved` re-checks it. */
  readonly canManage: boolean;
}

export function ErrorsScreen({ canManage }: ErrorsScreenProps) {
  const [status, setStatus] = useState<ErrorStatus>("open");
  const [selectedFingerprint, setSelectedFingerprint] = useState<string | null>(null);
  const [busyFingerprint, setBusyFingerprint] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const utils = api.useUtils();

  const errors = api.admin.recentErrors.useQuery({ status, limit: 100 });
  const setResolved = api.admin.setErrorResolved.useMutation();

  async function act(fingerprint: string, resolved: boolean) {
    setFailure(null);
    setBusyFingerprint(fingerprint);
    try {
      await setResolved.mutateAsync({ fingerprint, resolved });
      await utils.admin.recentErrors.invalidate();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "That didn't save. Please try again.");
    } finally {
      setBusyFingerprint(null);
    }
  }

  const rows: ErrorRowView[] = errors.data?.errors ?? [];
  const selected = rows.find((row) => row.fingerprint === selectedFingerprint) ?? null;

  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
      <div className="min-w-0 flex-1">
        {errors.isError && (
          <Notice tone="danger" className="mb-3">
            {errors.error.message}
          </Notice>
        )}
        {failure && (
          <Notice tone="danger" role="alert" className="mb-3">
            {failure}
          </Notice>
        )}
        <ErrorList
          rows={rows}
          status={status}
          onStatusChange={setStatus}
          onSelect={(row) => setSelectedFingerprint(row.fingerprint)}
          selectedFingerprint={selectedFingerprint}
          busyFingerprint={busyFingerprint}
          formatTime={(date) => date.toLocaleString("en-US")}
          theme="light"
          {...(canManage
            ? {
                onResolve: (fingerprint: string) => act(fingerprint, true),
                onReopen: (fingerprint: string) => act(fingerprint, false),
              }
            : {})}
        />
      </div>

      {selected && (
        <Card className="w-full lg:w-[420px]">
          <ErrorDetail
            error={selected}
            busy={busyFingerprint === selected.fingerprint}
            formatTime={(date) => date.toLocaleString("en-US")}
            theme="light"
            onClose={() => setSelectedFingerprint(null)}
            {...(canManage
              ? {
                  onResolve: () => act(selected.fingerprint, true),
                  onReopen: () => act(selected.fingerprint, false),
                }
              : {})}
          />
        </Card>
      )}
    </div>
  );
}
