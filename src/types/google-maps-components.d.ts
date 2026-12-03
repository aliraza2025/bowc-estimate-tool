import type { DetailedHTMLProps, HTMLAttributes } from "react";

type GmpxApiLoaderProps = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
  "solution-channel"?: string;
};

type GmpxPlacePickerProps = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
  type?: string;
  placeholder?: string;
  disabled?: boolean;
};

declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "gmpx-api-loader": GmpxApiLoaderProps;
      "gmpx-place-picker": GmpxPlacePickerProps;
    }
  }
}

export {};
