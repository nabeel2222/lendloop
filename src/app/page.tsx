import { SignedIn, SignedOut, SignInButton, UserButton } from "@clerk/nextjs";

export default function HomePage() {
  return (
    <main>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 32 }}>
        <div>
          <h1 style={{ margin: 0 }}>LendLoop</h1>
          <p style={{ margin: "4px 0 0", color: "#555" }}>Borrow what you need. Lend what you don’t.</p>
        </div>
        <div>
          <SignedOut>
            <SignInButton mode="modal">
              <button style={{ padding: "8px 16px", cursor: "pointer" }}>Sign in to lend or borrow</button>
            </SignInButton>
          </SignedOut>
          <SignedIn>
            <UserButton />
          </SignedIn>
        </div>
      </header>

      <SignedOut>
        <section>
          <h2>Available Neighborhood Tools</h2>
          <p style={{ color: "#666", fontSize: 14 }}>
            Public view shows tool name and category only (owner details hidden for privacy).
          </p>
        </section>
      </SignedOut>

      <SignedIn>
        <section>
          <h2>Tool Catalog &amp; Borrow Requests</h2>
          <p>Filter by category, manage My Listings, My Requests, and Incoming Requests.</p>
        </section>
      </SignedIn>
    </main>
  );
}
