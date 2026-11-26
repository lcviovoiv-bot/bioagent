"use client";

import { createContext, useContext } from "react";

export const WorkbenchProjectId = createContext<string | undefined>(undefined);
export const useWorkbenchProjectId = () => useContext(WorkbenchProjectId);
