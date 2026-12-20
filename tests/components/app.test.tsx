// @vitest-environment jsdom
import { act, cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GPS_IDLE } from "@/lib/hearth/gps";
import { useLive } from "@/lib/hearth/live";
import { useUpdate } from "@/lib/hearth/pwa";
import { useHearth } from "@/lib/hearth/store";
import { useUi } from "@/lib/hearth/ui";
import { Home } from "@/routes/Home";
import { makeServer } from "../helpers.ts";

// Leaflet needs real layout; the map is exercised in the browser instead.
vi.mock("@/components/hearth/MapCanvas", () => ({ MapCanvas: () => <div data-testid="map" /> }));

let server: ReturnType<typeof makeServer>;
let online = true;

beforeEach(() => {
  server = makeServer();
  online = true;
  localStorage.clear();
  useHearth.getState().reset();
  useLive.setState({ session: null, base: null, outbox: [], connection: "idle" });
  useUi.setState({
    mode: "demo",
    tab: "people",
    selectedId: null,
    dialog: null,
    toasts: [],
    introSeen: false,
    wantGps: false,
    gps: GPS_IDLE,
  });
  vi.stubGlobal("fetch", (url: string, init: RequestInit) =>
    online ? server.app.request(url, init) : Promise.reject(new TypeError("offline")),
  );
  window.history.replaceState(null, "", "/");
});
afterEach(cleanup);

const panel = () => screen.getByRole("region", { name: "Circle" });

describe("demo circle", () => {
  it("shows the family and says where sharing stands", async () => {
    const user = userEvent.setup();
    render(<Home />);
    expect(within(panel()).getByText("Where are they")).toBeTruthy();
    expect(screen.getByTestId("privacy-strip").textContent).toContain("GPS is off");
    await user.click(screen.getByRole("button", { name: /pause sharing/i }));
    expect(screen.getByTestId("privacy-strip").textContent).toContain("Sharing is OFF");
  });

  it("opens a person and confirms before removing them", async () => {
    const user = userEvent.setup();
    render(<Home />);
    await user.click(within(panel()).getByRole("button", { name: /Theo/ }));
    await user.click(screen.getByRole("button", { name: /remove from circle/i }));
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(useHearth.getState().members.some((m) => m.name === "Theo")).toBe(false);
  });

  it("validates the add and place forms", async () => {
    const user = userEvent.setup();
    render(<Home />);
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(screen.getByRole("button", { name: /add to the circle/i }));
    expect(screen.getByRole("alert").textContent).toBe("Add a name.");

    await user.click(screen.getByRole("tab", { name: /places/i }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await user.type(screen.getByLabelText("Name"), "Park");
    await user.clear(screen.getByLabelText("Radius in meters"));
    await user.type(screen.getByLabelText("Radius in meters"), "5");
    await user.click(screen.getByRole("button", { name: "Save place" }));
    expect(screen.getByRole("alert").textContent).toContain("Radius must be");
  });

  it("shows the empty log", async () => {
    useHearth.setState({ events: [] });
    const user = userEvent.setup();
    render(<Home />);
    await user.click(screen.getByRole("tab", { name: /log/i }));
    expect(screen.getByText(/Nothing yet/)).toBeTruthy();
  });

  it("explains a denied location and offers the map fallback", async () => {
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        watchPosition: (_ok: unknown, fail: (e: { code: number }) => void) => {
          fail({ code: 1 });
          return 1;
        },
        clearWatch: () => undefined,
      },
    });
    const user = userEvent.setup();
    render(<Home />);
    await user.click(within(panel()).getByRole("button", { name: /^YouThis phone/ }));
    await user.click(screen.getByRole("button", { name: "Use this phone’s GPS" }));
    expect(screen.getByRole("alert").textContent).toContain("Location is blocked");
    expect(screen.getByRole("button", { name: "Put me at the map center" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try location again" })).toBeTruthy();
  });
});

describe("live circle", () => {
  it("creates a circle, then makes and revokes an invite", async () => {
    const user = userEvent.setup();
    render(<Home />);
    await user.click(screen.getByRole("button", { name: "Create or join" }));
    const dialog = screen.getByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Create circle" }));
    expect(within(dialog).getByRole("alert").textContent).toBe("Add your name.");
    await user.type(within(dialog).getByLabelText("Your name"), "Ana");
    await user.click(within(dialog).getByRole("button", { name: "Create circle" }));

    expect(await screen.findByText(/only one here/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Invite someone" }));
    expect(await screen.findByText("None. Create one above.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Create invite" }));
    const invite = await screen.findByRole("region", { name: "New invite" });
    expect(invite.textContent).toContain(`${window.location.origin}/join/`);
    await user.click(await screen.findByRole("button", { name: "Revoke" }));
    expect(await screen.findByText("None. Create one above.")).toBeTruthy();
  });

  it("joins from a /join/<code> link", async () => {
    const owner = await server.create("Casa", "Ana");
    const { code } = await server.invite(owner);
    window.history.replaceState(null, "", `/join/${code}`);
    const user = userEvent.setup();
    render(<Home />);
    expect(await screen.findByText("Invite to “Casa”")).toBeTruthy();
    expect(window.location.pathname).toBe("/");
    await user.type(screen.getByLabelText("Your name"), "Maya");
    await user.click(screen.getByRole("button", { name: "Join circle" }));
    expect((await within(panel()).findAllByText("Ana")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Invite someone" })).toBeNull();
  });

  it("shows a clear error for a bad invite and a banner when offline", async () => {
    window.history.replaceState(null, "", "/join/2222222222222222");
    const user = userEvent.setup();
    render(<Home />);
    expect(await screen.findByText(/wrong, used up, expired or revoked/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Close" }));

    await act(() => useLive.getState().createCircle({ circleName: "C", memberName: "A", role: "parent" }));
    online = false;
    await act(() => useLive.getState().sync());
    expect(screen.getByRole("alert").textContent).toContain("Can’t reach the Hearth server");
  });
});

describe("app updates", () => {
  afterEach(() => useUpdate.setState({ apply: null }));

  it("offers a reload only when a new version is waiting", async () => {
    const apply = vi.fn();
    const user = userEvent.setup();
    render(<Home />);
    expect(screen.queryByText(/new version/)).toBeNull();
    act(() => useUpdate.setState({ apply }));
    expect(screen.getByText("A new version of Hearth is ready.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Reload" }));
    expect(apply).toHaveBeenCalledOnce();
  });
});
