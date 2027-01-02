import { type ThemeName, themeCss } from "@yuske-nakajima/tako-plugin-kit";
import "../pane/lanes.css";
import "../pane/style.css";
import "../pane/picker.css";
import "../pane/rows.css";
import "../pane/detail.css";
import "../pane/menu.css";
import "./catalog.css";
import { button, element } from "../pane/dom.js";
import { SAMPLES } from "./samples.js";

const root = document.documentElement;
const setTheme = (theme: ThemeName) => {
  root.dataset.takoTheme = theme;
  root.dataset.theme = theme;
};

document.head.append(element("style", {}, themeCss()));
setTheme("light");
document.body.append(
  element(
    "div",
    { className: "group" },
    button("Light", () => setTheme("light")),
    button("Dark", () => setTheme("dark")),
  ),
  ...SAMPLES.map(({ name, create }) =>
    element(
      "section",
      { className: "sample" },
      element("h2", {}, name),
      create(),
    ),
  ),
);
