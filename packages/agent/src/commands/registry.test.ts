import { describe, expect, it, vi } from "vitest";
import { CommandRegistry } from "./registry.js";

describe("CommandRegistry", () => {
	it("parses /cmd with and without args", () => {
		const r = new CommandRegistry();
		expect(r.parse("/help")).toEqual({ name: "help", args: "" });
		expect(r.parse("/rename my session name")).toEqual({ name: "rename", args: "my session name" });
		expect(r.parse("/Stop")).toEqual({ name: "stop", args: "" });
		expect(r.parse("hello")).toBeNull();
		expect(r.parse("")).toBeNull();
	});

	it("parse edge cases", () => {
		const r = new CommandRegistry();
		// bare slash → name="" (unknown command, not null — still dispatched so registry returns undefined)
		expect(r.parse("/")).toEqual({ name: "", args: "" });
		// args preserve internal spaces
		expect(r.parse("/rename foo  bar")).toEqual({ name: "rename", args: "foo  bar" });
		// non-slash prefix → null
		expect(r.parse(" /help")).toBeNull();
		expect(r.parse("text /help")).toBeNull();
	});

	it("find returns undefined for bare-slash empty name (no command registered as '')", () => {
		const r = new CommandRegistry();
		r.register({ name: "help", description: "h", execute: vi.fn() });
		// parse("/") → name:""; find("") → undefined → app sends "Unknown command"
		const parsed = r.parse("/");
		expect(parsed).not.toBeNull();
		expect(r.find(parsed!.name)).toBeUndefined();
	});

	it("registers and finds commands case-insensitively", () => {
		const r = new CommandRegistry();
		r.register({ name: "help", description: "h", execute: vi.fn() });
		expect(r.find("help")).toBeDefined();
		expect(r.find("HELP")).toBeDefined();
		expect(r.find("missing")).toBeUndefined();
	});

	it("list() returns all registered commands", () => {
		const r = new CommandRegistry();
		r.register({ name: "help", description: "h", execute: vi.fn() });
		r.register({ name: "stop", description: "s", execute: vi.fn() });
		expect(r.list()).toHaveLength(2);
	});
});
