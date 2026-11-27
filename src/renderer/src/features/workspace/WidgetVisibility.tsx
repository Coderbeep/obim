import { createContext, useContext, type ReactNode } from "react";

const WidgetVisibilityContext = createContext(true);

export const useWidgetVisibility = (): boolean => useContext(WidgetVisibilityContext);

export const WidgetVisibilityProvider = ({ children, visible }: { children: ReactNode; visible: boolean }) => (
  <WidgetVisibilityContext.Provider value={useWidgetVisibility() && visible}>
    {children}
  </WidgetVisibilityContext.Provider>
);
