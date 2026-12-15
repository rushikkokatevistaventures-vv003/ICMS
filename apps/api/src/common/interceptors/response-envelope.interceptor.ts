import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
  StreamableFile,
} from '@nestjs/common';
import { Observable, map } from 'rxjs';

export interface ApiEnvelope<T> {
  data: T;
  meta: {
    timestamp: string;
    [key: string]: unknown;
  };
}

@Injectable()
export class ResponseEnvelopeInterceptor<T> implements NestInterceptor<
  T,
  ApiEnvelope<T> | StreamableFile
> {
  intercept(
    _context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ApiEnvelope<T> | StreamableFile> {
    return next.handle().pipe(
      map((payload) => {
        if (payload instanceof StreamableFile) {
          return payload;
        }
        if (payload && typeof payload === 'object' && 'data' in payload && 'meta' in payload) {
          return payload as unknown as ApiEnvelope<T>;
        }
        return {
          data: payload,
          meta: {
            timestamp: new Date().toISOString(),
          },
        };
      }),
    );
  }
}
