const windows = "https://github.com/JadElayan/warroom-ai/releases/download/v2.12.1/War-Room-Windows-x64.zip";
export function DesktopLink() {
  return (
    <span className="desktop-links">
      <a className="desktop-link" href={windows}>
        <svg aria-hidden="true" width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
          <path d="M1 2.7 7 1.9V7.4H1zm7-1L15 1v6.4H8zM1 8.5h6v5.6l-6-.8zm7 0h7V15l-7-.8z" />
        </svg>
        Download for Windows <span aria-hidden="true">↓</span>
      </a>
      <a className="desktop-link" href="/mac">
        Download for Mac <span aria-hidden="true">↓</span>
      </a>
    </span>
  );
}
