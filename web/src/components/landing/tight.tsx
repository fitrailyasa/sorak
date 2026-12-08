import { Fragment } from "react";

/** Pulls trailing punctuation closer: Plus Jakarta Sans sets wide side bearings on , . : at tight display tracking. */
export function Tight({ text }: { text: string }) {
  const parts = text.split(/([.,:!?](?=\s|$))/);
  return (
    <>
      {parts.map((part, index) =>
        /^[.,:!?]$/.test(part) ? (
          <span key={index} className="lp-punct">{part}</span>
        ) : (
          <Fragment key={index}>{part}</Fragment>
        ),
      )}
    </>
  );
}
