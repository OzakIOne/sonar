import { Schema } from "effect";
import * as Stream from "effect/Stream";
import { makeState } from "./state.ts";

export const ActiveRoom = Schema.NullOr(
  Schema.Struct({ roomId: Schema.String, viewerId: Schema.String, hostName: Schema.String }),
);

export type ActiveRoom = typeof ActiveRoom.Type;

const state = makeState<ActiveRoom>(null);

export const activeRoom = {
  current: state.get,
  changes: (): Stream.Stream<ActiveRoom> => state.changes(),
};

export const setActiveRoom = (room: NonNullable<ActiveRoom>): void => {
  const current = state.get();
  if (
    current !== null &&
    current.roomId === room.roomId &&
    current.viewerId === room.viewerId &&
    current.hostName === room.hostName
  ) {
    return;
  }
  state.set(room);
};

export const forgetActiveRoom = (roomId: string): void => {
  if (state.get()?.roomId === roomId) state.set(null);
};

export const clearActiveRoom = (): void => state.set(null);
