import { cn } from "cn";
import { AArrowDown, AArrowUp } from "lucide-react";
import { useId } from "react";
import { Button } from "@/components/ui/button";
import {
  stepTextSize,
  TEXT_SIZES,
  textSizeIndex,
  useTextSizePreference,
  type TextSize,
} from "./text-size";
import "./text-size-controls.css";

export interface TextSizeControlsProps {
  /** Controlled active size. When omitted, reads and persists `choraleSize`. */
  value?: TextSize;
  /** Called with the next size when a button is activated. */
  onChange?: (size: TextSize) => void;
  /** Visible label for the group and readout (defaults to `"Text size"`). */
  label?: string;
  /** Optional wrapper id. */
  id?: string;
  /** Optional class added to the scoped root element. */
  className?: string;
  /** Whether uncontrolled usage applies the size to `document.documentElement`. */
  applyToRoot?: boolean;
}

export function TextSizeControls({
  value,
  onChange,
  label = "Text size",
  id,
  className,
  applyToRoot = true,
}: TextSizeControlsProps) {
  const generatedId = useId();
  const labelId = `${generatedId}-label`;
  const outputId = `${generatedId}-value`;
  const isControlled = value !== undefined;
  const preference = useTextSizePreference({
    apply: isControlled ? false : applyToRoot,
  });

  const activeSize = isControlled ? value : preference.size;
  const activeIndex = textSizeIndex(activeSize);
  const canDecrease = activeIndex > 0;
  const canIncrease = activeIndex < TEXT_SIZES.length - 1;

  const choose = (delta: -1 | 1) => {
    const next = stepTextSize(activeSize, delta);
    if (next === activeSize) return;
    if (isControlled) onChange?.(next);
    else {
      preference.setSize(next);
      onChange?.(next);
    }
  };

  return (
    <div
      id={id}
      role="group"
      aria-labelledby={labelId}
      className={cn("chorale-text-size", className)}
      data-slot="text-size-controls"
      data-size={activeSize}
    >
      <label
        id={labelId}
        htmlFor={outputId}
        className="chorale-text-size__label"
      >
        {label}
      </label>
      <div className="chorale-text-size__row">
        <Button
          type="button"
          focusableWhenDisabled
          variant="secondary"
          className="chorale-text-size__button"
          aria-label="Smaller text"
          aria-controls={outputId}
          disabled={!canDecrease}
          onClick={() => choose(-1)}
        >
          <AArrowDown aria-hidden="true" className="chorale-text-size__icon" />
        </Button>
        <output
          id={outputId}
          className="chorale-text-size__value"
          aria-live="polite"
          aria-atomic="true"
        >
          {activeSize} px
        </output>
        <Button
          type="button"
          focusableWhenDisabled
          variant="secondary"
          className="chorale-text-size__button"
          aria-label="Larger text"
          aria-controls={outputId}
          disabled={!canIncrease}
          onClick={() => choose(1)}
        >
          <AArrowUp aria-hidden="true" className="chorale-text-size__icon" />
        </Button>
      </div>
    </div>
  );
}
