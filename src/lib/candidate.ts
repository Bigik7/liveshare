import type { IceCandidate } from "../../shared/protocol.ts";

export function toInit(candidate: IceCandidate): RTCIceCandidateInit {
  return {
    candidate: candidate.candidate,
    sdpMid: candidate.sdpMid,
    sdpMLineIndex: candidate.sdpMLineIndex,
    usernameFragment: candidate.usernameFragment ?? undefined,
  };
}

export function fromEvent(candidate: RTCIceCandidate): IceCandidate | null {
  const json = candidate.toJSON();
  if (!json.candidate) return null;
  return {
    candidate: json.candidate,
    sdpMid: json.sdpMid ?? null,
    sdpMLineIndex: json.sdpMLineIndex ?? null,
    ...(json.usernameFragment ? { usernameFragment: json.usernameFragment } : {}),
  };
}
