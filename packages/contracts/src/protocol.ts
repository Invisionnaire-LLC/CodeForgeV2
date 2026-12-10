import { z } from "zod/mini";

/** Bump on any wire change a peer must know about; additive field changes do not need it. */
export const PROTOCOL_VERSION = 1;
/** Oldest peer protocol this build still talks to. */
export const MIN_PEER_PROTOCOL_VERSION = 1;

export const Handshake = z.object({
  protocolVersion: z.int().check(z.positive()),
  minPeerProtocolVersion: z.int().check(z.positive()),
  appVersion: z.string().check(z.minLength(1)),
  capabilityFlags: z.array(z.string()),
});
export type Handshake = z.infer<typeof Handshake>;

export type SkewVerdict = "compatible" | "peer-too-old" | "self-too-old";

/** Decides whether `self` can talk to `peer`; both sides run the same function. */
export function compareProtocol(
  self: Pick<Handshake, "protocolVersion" | "minPeerProtocolVersion">,
  peer: Pick<Handshake, "protocolVersion" | "minPeerProtocolVersion">,
): SkewVerdict {
  if (peer.protocolVersion < self.minPeerProtocolVersion) return "peer-too-old";
  if (self.protocolVersion < peer.minPeerProtocolVersion) return "self-too-old";
  return "compatible";
}
