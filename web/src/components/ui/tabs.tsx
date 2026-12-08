"use client"

import { Tabs as TabsPrimitive } from "@base-ui/react/tabs"
import { cn } from "cn"

function Tabs({ className, ...props }: TabsPrimitive.Root.Props) {
  return <TabsPrimitive.Root data-slot="tabs" className={cn("grid gap-4", className)} {...props} />
}

/** The list carries a sliding indicator: Base UI measures the active tab into --active-tab-* variables. */
function TabsList({ className, children, ...props }: TabsPrimitive.List.Props) {
  return (
    <TabsPrimitive.List data-slot="tabs-list" className={cn("relative flex flex-wrap gap-2", className)} {...props}>
      {children}
      <TabsPrimitive.Indicator
        data-slot="tabs-indicator"
        className="pointer-events-none absolute top-(--active-tab-top) left-(--active-tab-left) z-0 h-(--active-tab-height) w-(--active-tab-width) rounded-full bg-primary transition-[left,top,width,height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
      />
    </TabsPrimitive.List>
  )
}

function TabsTrigger({ className, ...props }: TabsPrimitive.Tab.Props) {
  return (
    <TabsPrimitive.Tab
      data-slot="tabs-trigger"
      className={cn("relative z-[1] rounded-full px-3 py-1.5 text-sm font-semibold text-muted-foreground transition-[color,transform] duration-200 hover:text-foreground active:scale-[0.97] data-active:text-primary-foreground", className)}
      {...props}
    />
  )
}

function TabsContent({ className, ...props }: TabsPrimitive.Panel.Props) {
  return <TabsPrimitive.Panel data-slot="tabs-panel" className={cn("grid gap-4", className)} {...props} />
}

export { Tabs, TabsList, TabsTrigger, TabsContent }
