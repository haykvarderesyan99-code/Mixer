type BrandMarkProps = {
  size?: "sm" | "md" | "lg";
};

const sizeMap = {
  sm: "h-11 w-11 text-lg",
  md: "h-14 w-14 text-2xl",
  lg: "h-16 w-16 text-3xl",
};

export default function BrandMark({ size = "md" }: BrandMarkProps) {
  const logoUrl = import.meta.env.VITE_MIXER_LOGO_URL;

  return (
    <div
      className={`mixer-brand-mark relative flex items-center justify-center rounded-[1.4rem] bg-gradient-to-br from-fuchsia-500 via-indigo-500 to-sky-500 text-white shadow-[0_20px_40px_rgba(99,102,241,0.35)] ${sizeMap[size]}`}
    >
      {logoUrl ? (
        <img src={logoUrl} alt="Mixer logo" className="h-full w-full rounded-[1.4rem] object-cover" />
      ) : (
        <span className="mixer-brand-letter font-black tracking-[0.15em]">M</span>
      )}
      <span className="mixer-brand-indicator absolute bottom-1 right-1 h-2.5 w-2.5 rounded-full bg-cyan-300 shadow-[0_0_10px_rgba(34,211,238,0.9)]" />
    </div>
  );
}
