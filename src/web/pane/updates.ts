export interface UpdateHandlers {
  onUpdate: () => Promise<void>;
  onError: (error: unknown) => void;
  onConnection: (isConnected: boolean) => void;
}

/** リポジトリの変化を受け取る。続けて届いた変化は、まとめて 1 度だけ伝える。 */
export class Updates {
  #events: EventSource | null = null;
  #running = false;
  #again = false;

  constructor(private readonly handlers: UpdateHandlers) {}

  watch(repository: string): void {
    this.#events?.close();
    const events = new EventSource(
      `/events?${new URLSearchParams({ repository })}`,
    );
    this.#events = events;
    let lost = false;
    events.addEventListener("message", () => this.request());
    events.addEventListener("error", () => {
      if (this.#events !== events) return;
      lost = true;
      this.handlers.onConnection(false);
    });
    events.addEventListener("open", () => {
      if (!lost) return;
      lost = false;
      this.handlers.onConnection(true);
      this.request();
    });
  }

  request(): void {
    this.#again = true;
    if (!this.#running) void this.#run();
  }

  async #run(): Promise<void> {
    this.#running = true;
    try {
      while (this.#again) {
        this.#again = false;
        await this.handlers.onUpdate();
      }
    } catch (error) {
      this.handlers.onError(error);
    } finally {
      this.#running = false;
    }
  }
}
