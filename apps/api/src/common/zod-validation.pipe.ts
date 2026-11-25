import { HttpStatus, Injectable, type ArgumentMetadata, type PipeTransform } from '@nestjs/common';
import { z } from 'zod';
import { AppError } from './app-error.js';

/**
 * A request-body class that carries its Zod schema, e.g.
 *
 *   const NewCustomer = z.object({ name: z.string().min(1) });
 *   export class NewCustomerDto extends zodDto(NewCustomer) {}
 *   @Post() create(@Body() body: NewCustomerDto) { ... }
 */
export function zodDto<S extends z.ZodType>(schema: S) {
  class ZodDto {
    static readonly schema = schema;
  }
  return ZodDto as unknown as { new (): z.infer<S>; schema: S };
}

function schemaOf(metatype: unknown): z.ZodType | undefined {
  if (typeof metatype !== 'function') return undefined;
  const schema = (metatype as { schema?: unknown }).schema;
  return schema instanceof z.ZodType ? schema : undefined;
}

/** Global pipe: validates any body/query/param whose type was made with `zodDto`. */
@Injectable()
export class ZodValidationPipe implements PipeTransform {
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    const schema = schemaOf(metadata.metatype);
    if (!schema) return value;
    const result = schema.safeParse(value);
    if (result.success) return result.data;
    throw new AppError(
      'VALIDATION_FAILED',
      'Some fields are missing or not valid.',
      HttpStatus.BAD_REQUEST,
      result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }
}
