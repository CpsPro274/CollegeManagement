function SvkmLogo({ size = 32, showText = false, subtitle = "" }) {
  return (
    <span
      className="svkm-logo-wrap"
      style={{ display: "inline-flex", alignItems: "center", gap: "10px" }}
    >
      <img
        src="/svkm-logo.webp"
        alt="SVKM Logo"
        width={size}
        height={size}
        style={{
          width: `${size}px`,
          height: `${size}px`,
          objectFit: "contain",
          borderRadius: "6px",
          flexShrink: 0,
          display: "block",
        }}
      />
      {showText && (
        <span
          style={{
            display: "inline-flex",
            flexDirection: "column",
            lineHeight: 1.15,
            textAlign: "left",
          }}
        >
          <span style={{ fontWeight: 800, letterSpacing: "0.04em" }}>SVKM</span>
          {subtitle && (
            <span
              style={{
                fontSize: "0.68rem",
                fontWeight: 600,
                opacity: 0.72,
                letterSpacing: "0.02em",
              }}
            >
              {subtitle}
            </span>
          )}           
        </span>
      )}
    </span>
  );
}

export default SvkmLogo;
