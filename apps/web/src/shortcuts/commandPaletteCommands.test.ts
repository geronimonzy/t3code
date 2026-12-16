import type { AnyRouter } from "@tanstack/react-router";
import { expect, it, vi } from "vite-plus/test";

import { installCommandPaletteCommands } from "./commandPaletteCommands";
import * as dispatcher from "./dispatcher";

it.each(["usage.open", "issues.toggle", "pullRequests.toggle"] as const)(
  "consumes a held %s shortcut without navigating again",
  (command) => {
    using register = vi.spyOn(dispatcher, "registerCommands").mockReturnValue(() => {});
    const navigate = vi.fn();
    const router = { navigate, state: { location: { pathname: "/" } } } as unknown as AnyRouter;
    using stack = new DisposableStack();
    stack.defer(installCommandPaletteCommands(router));
    const event = { repeat: true, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    register.mock.calls[1]![0][command]!(event as unknown as KeyboardEvent);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(event.stopPropagation).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
  },
);
