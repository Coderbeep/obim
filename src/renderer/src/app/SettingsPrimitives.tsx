import type { ComponentProps, ReactNode } from "react";

import { cn } from "@renderer/shared/classNames";
import type { IconComponent } from "@renderer/shared/icons/types";

export const SettingsPage = ({
  children,
  title,
  description,
}: {
  children: ReactNode;
  title: string;
  description?: ReactNode;
}) => (
  <section className="settings-page" aria-label={title}>
    <header className="settings-page-heading">
      <h2>{title}</h2>
      {description ? <p>{description}</p> : null}
    </header>
    <div className="settings-groups">{children}</div>
  </section>
);

export const SettingsGroup = ({
  children,
  className,
  title,
  headingId,
  ...props
}: Omit<ComponentProps<"section">, "title"> & { title: ReactNode; headingId?: string }) => (
  <section className={cn("settings-group", className)} {...props}>
    <h3 id={headingId}>{title}</h3>
    <div className="settings-group-card">{children}</div>
  </section>
);

export const SettingsRow = ({
  children,
  className,
  controlClassName,
  description,
  htmlFor,
  label,
  icon: Icon,
  ...props
}: Omit<ComponentProps<"div">, "children"> & {
  children?: ReactNode;
  controlClassName?: string;
  description?: ReactNode;
  htmlFor?: string;
  label: ReactNode;
  icon?: IconComponent;
}) => {
  const Copy = htmlFor ? "label" : "div";
  return (
    <div className={cn("settings-row", className)} {...props}>
      <Copy className={cn("settings-row-copy", Icon && "settings-row-copy-with-icon")} htmlFor={htmlFor}>
        {Icon ? <Icon size={14} aria-hidden="true" /> : null}
        {typeof label === "string" ? <strong>{label}</strong> : label}
        {typeof description === "string" ? <span>{description}</span> : description}
      </Copy>
      <div className={cn("settings-row-control", controlClassName)}>{children}</div>
    </div>
  );
};
