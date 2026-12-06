// Chat channels: inbound events are validated, Telegram updates parsed, markup escaped.

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { inlineKeyboard, parseUpdate, toIncoming, toTelegramHtml } from "@perch/channel-telegram";
import { MAX_BUTTON_DATA, parseInboundEvent } from "@perch/channels";

describe("inbound events", () => {
  const base = { channel: "telegram", address: "5", externalUserId: "5" };

  test("inbound events: unknown channels, extra fields and oversized payloads are rejected", () => {
    assert.equal(parseInboundEvent({ ...base, channel: "carrier-pigeon", kind: "message", text: "hi" }), null);
    assert.equal(parseInboundEvent({ ...base, kind: "message", text: "hi", admin: true }), null);
    assert.equal(parseInboundEvent({ ...base, kind: "button", data: "x".repeat(MAX_BUTTON_DATA + 1) }), null);
    assert.equal(parseInboundEvent({ ...base, kind: "message" }), null);
    assert.equal(parseInboundEvent({ ...base, address: "", kind: "message", text: "hi" }), null);
    assert.equal(parseInboundEvent("nope"), null);
  });
});

describe("telegram", () => {
  test("parseUpdate accepts a text message and rejects bots and junk", () => {
    const ok = parseUpdate({
      update_id: 7,
      message: { text: "/start", chat: { id: 42 }, from: { id: 99, is_bot: false } },
    });
    assert.deepEqual(ok, { updateId: 7, message: { chatId: 42n, userId: 99n, text: "/start" }, callback: null });
    const press = parseUpdate({
      update_id: 11,
      callback_query: { id: "q1", data: "ap:5:abc", from: { id: 99 }, message: { message_id: 3, chat: { id: 42 } } },
    });
    assert.deepEqual(press?.callback, { id: "q1", chatId: 42n, messageId: 3, userId: 99n, data: "ap:5:abc" });
    const botPress = parseUpdate({
      update_id: 12,
      callback_query: {
        id: "q",
        data: "x",
        from: { id: 1, is_bot: true },
        message: { message_id: 1, chat: { id: 1 } },
      },
    });
    assert.equal(botPress?.callback, null);
    assert.equal(
      parseUpdate({ update_id: 8, message: { text: "hi", chat: { id: 1 }, from: { id: 2, is_bot: true } } })?.message,
      null,
    );
    assert.equal(
      parseUpdate({ update_id: 9, message: { photo: [], chat: { id: 1 }, from: { id: 2 } } })?.message,
      null,
    );
    assert.equal(
      parseUpdate({ update_id: 10, message: { text: "x", chat: { id: "1" }, from: { id: 2 } } })?.message,
      null,
    );
    assert.equal(parseUpdate({ nope: true }), null);
    assert.equal(parseUpdate(null), null);
  });

  test("ingress: private-chat updates become channel-neutral events; groups are ignored", () => {
    const message = toIncoming({ updateId: 1, message: { chatId: 5n, userId: 5n, text: "hi" }, callback: null });
    assert.deepEqual(message?.event, {
      kind: "message",
      channel: "telegram",
      address: "5",
      externalUserId: "5",
      text: "hi",
    });
    const press = toIncoming({
      updateId: 2,
      message: null,
      callback: { id: "q", chatId: 5n, messageId: 9, userId: 5n, data: "ap:1:0123456789abcdef" },
    });
    assert.deepEqual(press?.event, {
      kind: "button",
      channel: "telegram",
      address: "5",
      externalUserId: "5",
      data: "ap:1:0123456789abcdef",
    });
    assert.equal(toIncoming({ updateId: 3, message: { chatId: -100n, userId: 5n, text: "hi" }, callback: null }), null);
    // Every event the adapter makes passes the gateway-to-worker validation.
    assert.ok(parseInboundEvent(JSON.parse(JSON.stringify(message.event))));
  });

  test("neutral markup renders as escaped Telegram HTML", () => {
    assert.equal(
      toTelegramHtml("**Order #3** is open: 1 < 2 & [tx](https://sepolia.etherscan.io/tx/0xab)"),
      '<b>Order #3</b> is open: 1 &lt; 2 &amp; <a href="https://sepolia.etherscan.io/tx/0xab">tx</a>',
    );
    assert.equal(toTelegramHtml("<b>not markup</b> **half"), "&lt;b&gt;not markup&lt;/b&gt; **half");
    assert.equal(toTelegramHtml("[x](javascript:alert(1))"), "[x](javascript:alert(1))", "only http(s) links");
  });

  test("answer buttons share a row; app buttons open the mini app on their own row, or are dropped", () => {
    const buttons = [
      { label: "Approve", data: "ap:1:ab" },
      { label: "Cancel", data: "ca:1:ab" },
      { label: "Open dashboard", app: "position" as const },
    ];
    assert.deepEqual(inlineKeyboard(buttons, "https://perch.example/app/"), [
      [
        { text: "Approve", callback_data: "ap:1:ab" },
        { text: "Cancel", callback_data: "ca:1:ab" },
      ],
      [{ text: "Open dashboard", web_app: { url: "https://perch.example/app/?tab=position" } }],
    ]);
    assert.deepEqual(inlineKeyboard(buttons, null), [
      [
        { text: "Approve", callback_data: "ap:1:ab" },
        { text: "Cancel", callback_data: "ca:1:ab" },
      ],
    ]);
    assert.deepEqual(inlineKeyboard([{ label: "Open", app: "wallet" }], null), [], "no empty keyboard");
  });
});
