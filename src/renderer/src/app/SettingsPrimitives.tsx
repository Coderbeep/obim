import { useId, type ComponentProps, type ReactNode } from "react";

import { cn } from "@renderer/shared/classNames";
import type { IconComponent } from "@renderer/shared/icons/types";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@renderer/shared/ui/field";

export const SettingsPage = ({
  children,
  title,
  description,
}: {
  children: ReactNode;
  title: string;
  description?: ReactNode;
}) => {
  const headingId = useId();
  return (
    <section key={title} className="settings-page" aria-labelledby={headingId}>
      <header className="settings-page-heading">
        <h2 id={headingId}>{title}</h2>
        {description ? <p>{description}</p> : null}
      </header>
      <div className="settings-groups">{children}</div>
    </section>
  );
};

export const SettingsGroup = ({
  children,
  className,
  title,
  headingId,
  ...props
}: Omit<ComponentProps<"section">, "title"> & { title: ReactNode; headingId?: string }) => (
  <section className={cn("settings-group", className)} {...props}>
    <FieldSet>
      <FieldLegend>
        <h3 id={headingId}>{title}</h3>
      </FieldLegend>
      <FieldGroup className="settings-group-card">{children}</FieldGroup>
    </FieldSet>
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
}) => (
  <Field className={cn("settings-row", className)} orientation="horizontal" {...props}>
    <FieldContent className={cn("settings-row-copy", Icon && "settings-row-copy-with-icon")}>
      {Icon ? <Icon size={16} aria-hidden="true" /> : null}
      {htmlFor ? <FieldLabel htmlFor={htmlFor}>{label}</FieldLabel> : <FieldTitle>{label}</FieldTitle>}
      {description ? <FieldDescription>{description}</FieldDescription> : null}
    </FieldContent>
    {children != null ? <div className={cn("settings-row-control", controlClassName)}>{children}</div> : null}
  </Field>
);
