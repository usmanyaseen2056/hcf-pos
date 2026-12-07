import {
  Body,
  Controller,
  Get,
  HttpCode,
  Module,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { SignedIn } from '../auth/access.js';
import { Auth, type AuthContext } from '../auth/auth-context.js';
import { zodDto } from '../common/zod-validation.pipe.js';
import {
  CommentSchema,
  StatusSchema,
  TaskSchema,
  TasksService,
  type TaskView,
} from './tasks.service.js';

class TaskDto extends zodDto(TaskSchema) {}
class StatusDto extends zodDto(StatusSchema) {}
class CommentDto extends zodDto(CommentSchema) {}

const VIEWS: TaskView[] = ['mine', 'given', 'all', 'done'];

/** Phase 09: tasks & instructions (SRS 2.3). Everyone signed in has tasks. */
@Controller('tasks')
export class TasksController {
  constructor(private readonly tasks: TasksService) {}

  @SignedIn()
  @Get()
  list(@Query('view') view: string | undefined, @Auth() auth: AuthContext) {
    return this.tasks.list(VIEWS.includes(view as TaskView) ? (view as TaskView) : 'mine', auth);
  }

  @SignedIn()
  @Get('people')
  people() {
    return this.tasks.people();
  }

  @SignedIn()
  @Post()
  create(@Body() body: TaskDto, @Auth() auth: AuthContext) {
    return this.tasks.create(body, auth);
  }

  @SignedIn()
  @Get(':id')
  detail(@Param('id', ParseUUIDPipe) id: string, @Auth() auth: AuthContext) {
    return this.tasks.detail(id, auth);
  }

  @SignedIn()
  @Post(':id/status')
  @HttpCode(200)
  status(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: StatusDto,
    @Auth() auth: AuthContext,
  ) {
    return this.tasks.setStatus(id, body.status, auth);
  }

  @SignedIn()
  @Post(':id/comments')
  comment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: CommentDto,
    @Auth() auth: AuthContext,
  ) {
    return this.tasks.comment(id, body.body, auth);
  }
}

@Module({ controllers: [TasksController], providers: [TasksService], exports: [TasksService] })
export class TasksModule {}
