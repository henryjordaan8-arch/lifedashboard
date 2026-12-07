import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { AuthGate } from "./components/AuthGate";
import "./styles.css";

const root = createRoot(document.getElementById("root")!);

if (import.meta.env.VITE_APP === "1") {
  // Android app (see api.ts APP); a constant here, so web builds drop this branch.
  // The phone has its own layout (mobile/PhoneApp.tsx; .phone in styles.css).
  document.documentElement.classList.add("app");
  import("./mobile/MobileApp").then(({ MobileApp }) =>
    root.render(
      <StrictMode>
        <MobileApp />
      </StrictMode>,
    ),
  );
} else {
  root.render(
    <StrictMode>
      <AuthGate>{(signOut) => <App onSignOut={signOut} />}</AuthGate>
    </StrictMode>,
  );
}
