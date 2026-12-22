"use client";
// The call itself. Loaded only in the browser, when someone chooses to join.
import { LiveKitRoom, type LocalUserChoices, PreJoin, VideoConference } from "@livekit/components-react";
import "@livekit/components-styles";
import type { MeetingTicket } from "@persend/shared";
import { Alert, Button, Loading } from "@persend/ui";
import { DisconnectReason } from "livekit-client";
import { useState } from "react";
import { api, errorMessage } from "../../lib/api";
import { useAction } from "../../lib/queries";

export default function Call({ base, name, onExit }: { base: string; name: string; onExit: (notice?: string) => void }) {
  const [choices, setChoices] = useState<LocalUserChoices | null>(null);
  const [ticket, setTicket] = useState<MeetingTicket | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const join = useAction(async (picked: LocalUserChoices) => {
    setChoices(picked);
    setTicket(await api<MeetingTicket>(`${base}/join`, { method: "POST", body: {} }));
  });

  const left = async (reason?: DisconnectReason) => {
    await api(`${base}/leave`, { method: "POST", body: {} }).catch(() => {});
    onExit(reason === DisconnectReason.PARTICIPANT_REMOVED ? "You were removed from the call."
      : reason === DisconnectReason.ROOM_DELETED ? "The host ended the meeting."
      : reason === DisconnectReason.DUPLICATE_IDENTITY ? "You joined this meeting from another window."
      : undefined);
  };

  return (
    <div data-lk-theme="default" className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl">
      {join.isError && <Alert>{errorMessage(join.error)}</Alert>}
      {problem && <Alert>{problem}</Alert>}
      {!ticket || !choices ? (
        <div className="m-auto flex w-full max-w-md flex-col gap-2 p-3">
          {join.isPending ? <Loading /> : (
            <PreJoin joinLabel="Join now" defaults={{ username: name }} persistUserChoices={false}
              onError={() => setProblem("Your camera or microphone could not be opened. Check the browser's permission; you can still join without them.")}
              onSubmit={(picked) => join.mutate(picked)} />
          )}
          <Button variant="secondary" onClick={() => onExit()}>Back</Button>
        </div>
      ) : (
        <LiveKitRoom serverUrl={ticket.url} token={ticket.token} connect
          audio={choices.audioEnabled ? { deviceId: choices.audioDeviceId } : false}
          video={choices.videoEnabled ? { deviceId: choices.videoDeviceId } : false}
          onDisconnected={(reason) => void left(reason)}
          onMediaDeviceFailure={() => setProblem("Your camera or microphone could not be used. Check the browser's permission.")}
          onError={(error) => setProblem(`The call could not connect: ${error.message}`)}
          style={{ height: "100%" }}>
          <VideoConference />
        </LiveKitRoom>
      )}
    </div>
  );
}
