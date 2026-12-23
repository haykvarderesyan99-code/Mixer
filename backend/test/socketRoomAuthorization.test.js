import test from "node:test";
import assert from "node:assert/strict";
import {
    joinAuthorizedCallRoom,
    deliverAuthorizedRoomEvent,
} from "../lib/socketRoomAuthorization.js";

const chatId = "10000000-0000-4000-8000-000000000010";
const senderId = "10000000-0000-4000-8000-000000000001";
const validPeerId = "10000000-0000-4000-8000-000000000002";
const revokedPeerId = "10000000-0000-4000-8000-000000000003";
const room = `call:${chatId}`;

function makeSocket({ id, userId, accessToken = `token:${userId}` }) {
    const rooms = new Set();
    const events = [];
    return {
        id,
        data: { resolvedUserId: userId, accessToken },
        rooms,
        events,
        async join(room) { rooms.add(room); },
        leave(room) { rooms.delete(room); },
        emit(event, payload) { events.push({ event, payload }); },
    };
}

test("call join does not send peer-joined to an existing revoked member", async () => {
    const sender = makeSocket({ id: "sender", userId: senderId });
    const validPeer = makeSocket({ id: "valid-peer", userId: validPeerId });
    const revokedPeer = makeSocket({ id: "revoked-peer", userId: revokedPeerId });
    const memberships = new Set([senderId, validPeerId]);
    const room = `call:${chatId}`;
    for (const socket of [validPeer, revokedPeer]) socket.rooms.add(room);

    const gateway = {
        async isMember({ userId }) {
            return memberships.has(userId);
        },
    };
    const io = {
        in() {
            return {
                async fetchSockets() {
                    return [sender, validPeer, revokedPeer];
                },
            };
        },
    };

    assert.equal(await joinAuthorizedCallRoom({
        io,
        chatGateway: gateway,
        socket: sender,
        chatId,
        room,
    }), true);

    assert.equal(validPeer.events.some((entry) => entry.event === "call:peer-joined"), true);
    assert.equal(revokedPeer.events.some((entry) => entry.event === "call:peer-joined"), false);
    assert.equal(revokedPeer.rooms.has(room), false);
});

test("call:joined is emitted only after authorization and room join", async () => {
    const order = [];
    const socket = makeSocket({ id: "first-peer", userId: senderId });
    socket.join = async (joinedRoom) => {
        order.push("join");
        socket.rooms.add(joinedRoom);
    };
    socket.emit = (event, payload) => {
        order.push(`emit:${event}`);
        socket.events.push({ event, payload });
    };
    const io = {
        in() {
            return { async fetchSockets() { return []; } };
        },
    };

    const denied = await joinAuthorizedCallRoom({
        io,
        chatGateway: {
            async isMember() {
                order.push("authorize");
                return false;
            },
        },
        socket,
        chatId,
        room,
    });

    assert.equal(denied, false);
    assert.deepEqual(order, ["authorize"]);
    assert.equal(socket.events.some(({ event }) => event === "call:joined"), false);
    assert.equal(socket.rooms.has(room), false);

    order.length = 0;
    const authorized = await joinAuthorizedCallRoom({
        io,
        chatGateway: {
            async isMember() {
                order.push("authorize");
                return true;
            },
        },
        socket,
        chatId,
        room,
    });

    assert.equal(authorized, true);
    assert.deepEqual(order.slice(0, 3), ["authorize", "join", "emit:call:joined"]);
    assert.equal(socket.events.filter(({ event }) => event === "call:joined").length, 1);
    assert.deepEqual(socket.events.at(-1), { event: "call:joined", payload: { room: chatId } });
});

test("protected call signaling fails closed for revoked sender and recipient", async () => {
    const sender = makeSocket({ id: "sender", userId: senderId });
    const revokedPeer = makeSocket({ id: "revoked-peer", userId: revokedPeerId });
    revokedPeer.rooms.add(`call:${chatId}`);
    const memberships = new Set([validPeerId]);
    const gateway = {
        async isMember({ userId }) {
            return memberships.has(userId);
        },
    };
    const io = {
        in() {
            return {
                async fetchSockets() {
                    return [sender, revokedPeer];
                },
            };
        },
    };

    assert.equal(await deliverAuthorizedRoomEvent({
        io,
        chatGateway: gateway,
        sender,
        chatId,
        room: `call:${chatId}`,
        event: "call:offer",
        payload: { offer: "test-offer" },
    }), false);
    assert.equal(revokedPeer.events.length, 0);
    assert.equal(sender.rooms.has(`call:${chatId}`), false);
});

test("revoked sender is removed from call room on signaling attempt", async () => {
    const sender = makeSocket({ id: "revoked-sender", userId: revokedPeerId });
    const validPeer = makeSocket({ id: "valid-peer", userId: validPeerId });
    sender.rooms.add(room);
    validPeer.rooms.add(room);

    const gateway = {
        async isMember({ userId }) {
            return userId === validPeerId;
        },
    };
    const io = {
        in() {
            return {
                async fetchSockets() {
                    return [sender, validPeer];
                },
            };
        },
    };

    const delivered = await deliverAuthorizedRoomEvent({
        io,
        chatGateway: gateway,
        sender,
        chatId,
        room,
        event: "call:ice-candidate",
        payload: { candidate: "cand" },
    });

    assert.equal(delivered, false);
    assert.equal(sender.rooms.has(room), false);
    assert.equal(validPeer.events.length, 0);
});
