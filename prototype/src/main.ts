import { mount } from "./effect-viewer.ts";
import type { Transport } from "./transport.ts";
import logo from "../../src/web/white_fivemesh.svg";
import "./style.css";

const container = document.getElementById("app")!;
document.querySelector<HTMLLinkElement>('link[rel="icon"]')!.href = logo;
const transport: Transport =
  import.meta.env.MODE === "nui"
    ? (await import("./nui-transport.ts")).createNuiTransport()
    : (await import("./mock.ts")).createMockTransport();
if (!transport.nui) document.documentElement.dataset.browserPreview = "";

mount(container, transport);
