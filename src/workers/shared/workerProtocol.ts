export interface WorkerProgressMessage {
  id: string;
  type: 'PROGRESS';
  current: number;
  total: number;
  percent: number;
}

export interface WorkerSuccessMessage<TPayload = any> {
  id: string;
  type: 'SUCCESS';
  payload: TPayload;
}

export interface WorkerErrorMessage {
  id: string;
  type: 'ERROR';
  error: string;
}

export type WorkerResponse<TPayload = any> =
  | WorkerProgressMessage
  | WorkerSuccessMessage<TPayload>
  | WorkerErrorMessage;

interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason: any) => void;
  onProgress?: (percent: number, current: number, total: number) => void;
}

export function createWorkerClient<TRequest extends { id: string }>(
  createWorker: () => Worker,
  workerName: string
) {
  let workerInstance: Worker | null = null;
  const pendingRequests = new Map<string, PendingRequest>();

  function getWorker(): Worker {
    if (!workerInstance) {
      workerInstance = createWorker();

      workerInstance.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const msg = event.data;
        if (!msg || !msg.id) return;

        const handlers = pendingRequests.get(msg.id);
        if (!handlers) return;

        if (msg.type === 'PROGRESS') {
          handlers.onProgress?.(msg.percent, msg.current, msg.total);
        } else if (msg.type === 'SUCCESS') {
          pendingRequests.delete(msg.id);
          handlers.resolve(msg.payload);
        } else if (msg.type === 'ERROR') {
          pendingRequests.delete(msg.id);
          handlers.reject(new Error(msg.error));
        }
      };

      workerInstance.onerror = (err) => {
        console.error(`[${workerName} Error]:`, err);
        const fatalError = new Error(`${workerName} encountered an unexpected error.`);
        pendingRequests.forEach(({ reject }) => reject(fatalError));
        pendingRequests.clear();
        workerInstance?.terminate();
        workerInstance = null;
      };

      workerInstance.onmessageerror = (err) => {
        console.error(`[${workerName} Message Error]:`, err);
        const cloneError = new Error(`${workerName} failed to deserialize worker response.`);
        pendingRequests.forEach(({ reject }) => reject(cloneError));
        pendingRequests.clear();
        workerInstance?.terminate();
        workerInstance = null;
      };
    }

    return workerInstance;
  }

  function send<TResponse>(
    request: TRequest,
    transferList: Transferable[] = [],
    onProgress?: (percent: number, current: number, total: number) => void
  ): Promise<TResponse> {
    const worker = getWorker();
    return new Promise<TResponse>((resolve, reject) => {
      pendingRequests.set(request.id, { resolve, reject, onProgress });
      try {
        worker.postMessage(request, transferList);
      } catch (err) {
        pendingRequests.delete(request.id);
        reject(err);
      }
    });
  }

  function terminate(): void {
    if (workerInstance) {
      workerInstance.terminate();
      workerInstance = null;
      const termError = new Error(`${workerName} was terminated.`);
      pendingRequests.forEach(({ reject }) => reject(termError));
      pendingRequests.clear();
    }
  }

  return { send, terminate };
}

