import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { sendImage } from '../assets/send-image.js';
import { RequirePermission, SignedIn } from '../auth/access.js';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { AppError } from '../common/app-error.js';
import { zodDto } from '../common/zod-validation.pipe.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { CategoriesService } from './categories.service.js';
import { ImportService } from './import/import.service.js';
import { MAX_IMPORT_BYTES } from './import/template.js';
import { ProductInputSchema } from './product-input.js';
import { MAX_PHOTO_BYTES, ProductsService } from './products.service.js';
import { SetInputSchema } from './set-input.js';
import { SetsService } from './sets.service.js';

class ProductDto extends zodDto(ProductInputSchema) {}
class SetDto extends zodDto(SetInputSchema) {}
class SkuSuggestionDto extends zodDto(
  z.object({
    product: z.string().trim().min(1).max(120),
    variant: z.string().trim().min(1).max(80),
    productId: z.uuid().optional(),
    taken: z.array(z.string().max(40)).max(500).default([]),
  }),
) {}
class CategoryDto extends zodDto(
  z.object({
    name: z.string().trim().min(1).max(60),
    isActive: z.boolean(),
    usesDimensions: z.boolean().default(true),
    sizeOptions: z.array(z.string().trim().min(1).max(30)).max(20).default([]),
    attributes: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(60),
          type: z.enum(['TEXT', 'NUMBER', 'SELECT']),
          unit: z
            .string()
            .trim()
            .max(10)
            .nullish()
            .transform((v) => v || null),
          options: z.array(z.string().trim().min(1).max(60)).max(50),
          isRequired: z.boolean().default(false),
        }),
      )
      .max(20),
  }),
) {}

class QuickCategoryDto extends zodDto(
  z.object({
    name: z.string().trim().min(1, 'Write the category name').max(60),
    usesDimensions: z.boolean().default(true),
    sizeOptions: z.array(z.string().trim().min(1).max(30)).max(20).default([]),
  }),
) {}

type Upload = { buffer: Buffer; originalname: string } | undefined;
const needFile = (file: Upload) => {
  if (!file) throw new AppError('FILE_MISSING', 'Choose a file.', HttpStatus.BAD_REQUEST);
  return file;
};

@Controller()
export class CatalogController {
  constructor(
    private readonly categories: CategoriesService,
    private readonly products: ProductsService,
    private readonly sets: SetsService,
    private readonly imports: ImportService,
    private readonly prisma: PrismaService,
  ) {}

  // ── Lists for the forms ──────────────────────────────────────────────
  @SignedIn()
  @Get('categories')
  listCategories() {
    return this.categories.list();
  }

  /**
   * "+ Add new category" on the product form (client request 1): people who add products may add
   * a category by name and size type. Its extra fields are set in Settings → Categories.
   */
  @RequirePermission('PRODUCTS_MANAGE')
  @Post('categories')
  quickAddCategory(@Body() body: QuickCategoryDto, @Auth() auth: AuthContext) {
    return this.categories.save(null, { ...body, isActive: true, attributes: [] }, auth);
  }

  @SignedIn()
  @Get('suppliers')
  suppliers() {
    return this.prisma.supplier.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
      select: { id: true, name: true },
    });
  }

  @SignedIn()
  @Get('tax-categories')
  taxCategories() {
    return this.prisma.taxCategory.findMany({
      orderBy: { name: 'desc' },
      select: { id: true, name: true, isTaxable: true },
    });
  }

  // ── Settings → Categories ────────────────────────────────────────────
  @RequirePermission('SETTINGS_MANAGE')
  @Post('settings/categories')
  addCategory(@Body() body: CategoryDto, @Auth() auth: AuthContext) {
    return this.categories.save(null, body, auth);
  }

  @RequirePermission('SETTINGS_MANAGE')
  @Put('settings/categories/:id')
  saveCategory(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CategoryDto,
    @Auth() auth: AuthContext,
  ) {
    return this.categories.save(id, body, auth);
  }

  // ── Import (before products/:id) ─────────────────────────────────────
  @RequirePermission('PRODUCTS_MANAGE')
  @Get('products/import/template')
  async template(@Res() res: Response) {
    const bytes = await this.imports.template();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="products-import.xlsx"');
    res.send(bytes);
  }

  @RequirePermission('PRODUCTS_MANAGE')
  @Post('products/import/check')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES + 1, files: 1 } }),
  )
  check(@UploadedFile() file: Upload, @Auth() auth: AuthContext) {
    const f = needFile(file);
    return this.imports.check(f.originalname, f.buffer, auth);
  }

  @RequirePermission('PRODUCTS_MANAGE')
  @Post('products/import')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: MAX_IMPORT_BYTES + 1, files: 1 } }),
  )
  import(@UploadedFile() file: Upload, @Body() body: { mode?: string }, @Auth() auth: AuthContext) {
    const f = needFile(file);
    return this.imports.import(
      f.originalname,
      f.buffer,
      body.mode === 'good-only' ? 'good-only' : 'all',
      auth,
    );
  }

  // ── Sets built from existing products (calculations.md §18) ──────────
  @RequirePermission('PRODUCTS_MANAGE')
  @Get('sets/items')
  setItems(@Query('search') search: string | undefined, @Auth() auth: AuthContext) {
    return this.sets.searchItems(search ?? '', auth);
  }

  @RequirePermission('PRODUCTS_MANAGE')
  @Get('sets/:id')
  set(@Param('id', ParseUUIDPipe) id: string, @Auth() auth: AuthContext) {
    return this.sets.get(id, auth);
  }

  @RequirePermission('PRODUCTS_MANAGE')
  @Post('sets')
  createSet(@Body() body: SetDto, @Auth() auth: AuthContext) {
    return this.sets.save(null, body, auth);
  }

  @RequirePermission('PRODUCTS_MANAGE')
  @Put('sets/:id')
  updateSet(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: SetDto,
    @Auth() auth: AuthContext,
  ) {
    return this.sets.save(id, body, auth);
  }

  // ── Products ─────────────────────────────────────────────────────────
  /** The form's "Generate" SKU button (client 2026-12-31). */
  @RequirePermission('PRODUCTS_MANAGE')
  @Post('products/sku-suggestion')
  skuSuggestion(@Body() body: SkuSuggestionDto) {
    return this.products.suggestCode(body);
  }

  @SignedIn()
  @Get('products/:id')
  product(@Param('id', ParseUUIDPipe) id: string, @Auth() auth: AuthContext) {
    return this.products.get(id, auth);
  }

  @RequirePermission('PRODUCTS_MANAGE')
  @Post('products')
  create(@Body() body: ProductDto, @Auth() auth: AuthContext) {
    return this.products.save(null, body, auth);
  }

  @RequirePermission('PRODUCTS_MANAGE')
  @Put('products/:id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: ProductDto,
    @Auth() auth: AuthContext,
  ) {
    return this.products.save(id, body, auth);
  }

  @RequirePermission('PRODUCTS_MANAGE')
  @Post('products/:id/photo')
  @UseInterceptors(
    FileInterceptor('photo', { limits: { fileSize: MAX_PHOTO_BYTES + 1, files: 1 } }),
  )
  async uploadPhoto(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile() file: Upload,
    @Auth() auth: AuthContext,
  ) {
    await this.products.uploadPhoto(id, needFile(file).buffer, auth);
    return { saved: true };
  }

  @SignedIn()
  @Get('products/:id/photo')
  async photo(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const photo = await this.products.photo(id);
    if (!photo) throw new AppError('NOT_FOUND', 'No photo yet.', HttpStatus.NOT_FOUND);
    sendImage(res, photo);
  }
}
