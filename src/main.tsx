import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { SessionProvider } from "./lib/session";
import App from "./App";
import { ConfirmarProvider } from "./components/Confirmar";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <SessionProvider>
        <ConfirmarProvider>
          <App />
        </ConfirmarProvider>
      </SessionProvider>
    </BrowserRouter>
  </StrictMode>,
);
