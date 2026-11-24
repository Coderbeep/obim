import { switchWorkspaceSafely } from "@renderer/features/files/workspaceTransition";
import { IconFolderOpen, IconWarningOctogonFill } from "@pierre/icons";
import { useSetAtom, useStore } from "jotai";
import { useState } from "react";

import { Button } from "@renderer/shared/ui/button";
import { Alert, AlertDescription, AlertTitle } from "@renderer/shared/ui/alert";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@renderer/shared/ui/card";
import { Spinner } from "@renderer/shared/ui/spinner";
import { isAppInitializedAtom } from "@renderer/store/appSessionStore";
import type { WorkspaceStatus } from "@shared/config";

export const InitializationCard = () => {
  const store = useStore();
  const setIsInitialized = useSetAtom(isAppInitializedAtom);
  const [workspaceStatus] = useState<WorkspaceStatus>(() => window.config.getWorkspaceStatusSync());
  const [isChoosing, setIsChoosing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const handleOnClick = async () => {
    setIsChoosing(true);
    setMessage(null);
    try {
      const result = await switchWorkspaceSafely(
        store,
        () => window.config.initializeConfig(),
        () => setIsInitialized(true),
        false,
      );
      if (result.status === "cancelled") {
        setMessage("No folder was selected. You can choose one whenever you're ready.");
      } else if (result.status === "error") {
        setMessage(result.error);
      }
    } finally {
      setIsChoosing(false);
    }
  };

  return (
    <main className="flex h-full select-none items-center justify-center bg-sidebar p-6">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <div className="mb-2 flex size-12 items-center justify-center rounded-lg bg-muted text-foreground">
            <IconFolderOpen size={24} aria-hidden="true" />
          </div>
          <CardTitle>
            {workspaceStatus.status === "unavailable" ? "Reconnect your workspace" : "Choose your workspace"}
          </CardTitle>
          <CardDescription>
            Obim keeps your notes as regular Markdown files in a folder you control. Choose an existing folder or create
            a new one in the system dialog.
          </CardDescription>
        </CardHeader>
        {workspaceStatus.status === "unavailable" || message ? (
          <CardContent className="flex flex-col gap-4">
            {workspaceStatus.status === "unavailable" ? (
              <Alert>
                <IconWarningOctogonFill aria-hidden="true" />
                <AlertTitle>Previous folder is unavailable</AlertTitle>
                <AlertDescription>
                  <p className="break-all">{workspaceStatus.path}</p>
                  <p>It may have moved, been renamed, or be on a disconnected drive.</p>
                </AlertDescription>
              </Alert>
            ) : null}
            {message ? (
              <p className="text-sm text-muted-foreground" role="status">
                {message}
              </p>
            ) : null}
          </CardContent>
        ) : null}
        <CardFooter className="flex flex-wrap items-center justify-between gap-4">
          <p className="max-w-60 text-xs text-muted-foreground">
            Your files stay local unless you sync the folder yourself.
          </p>
          <Button type="button" onClick={() => void handleOnClick()} disabled={isChoosing}>
            {isChoosing ? <Spinner data-icon="inline-start" /> : null}
            {isChoosing ? "Choosing…" : "Choose folder"}
          </Button>
        </CardFooter>
      </Card>
    </main>
  );
};
