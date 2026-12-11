import { inject, Injectable, InjectionToken, Provider } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterStateSnapshot, TitleStrategy } from '@angular/router';

export const APP_TITLE = new InjectionToken<string>('APP_TITLE');

/** Sets the document title to `<route title> | <application title>`. */
@Injectable()
export class AppTitleStrategy extends TitleStrategy {
  private readonly title = inject(Title);
  private readonly appTitle = inject(APP_TITLE);

  override updateTitle(snapshot: RouterStateSnapshot): void {
    const pageTitle = this.buildTitle(snapshot);
    this.title.setTitle(
      pageTitle ? `${pageTitle} | ${this.appTitle}` : this.appTitle,
    );
  }
}

/** Registers {@link AppTitleStrategy} with the given application title. */
export function provideAppTitle(appTitle: string): Provider[] {
  return [
    { provide: APP_TITLE, useValue: appTitle },
    { provide: TitleStrategy, useClass: AppTitleStrategy },
  ];
}
