// Global styles first: a component's own rules come later in the cascade, so
// they win ties with the base rules (a field that shows focus on its box can
// drop the default focus ring).
import "./styles/global.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/App";

const root = document.getElementById("root");
if (root) {
    createRoot(root).render(
        <StrictMode>
            <App />
        </StrictMode>,
    );
}
