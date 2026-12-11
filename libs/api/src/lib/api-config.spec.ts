import { TestBed } from '@angular/core/testing';
import { HttpClient } from '@angular/common/http';
import { API_CONFIG } from './api-config';
import { provideApi } from './provide-api';

describe('provideApi', () => {
  it('provides the API configuration and HttpClient', () => {
    TestBed.configureTestingModule({
      providers: [provideApi({ baseUrl: 'https://api.example.test' })],
    });

    expect(TestBed.inject(API_CONFIG)).toEqual({
      baseUrl: 'https://api.example.test',
    });
    expect(TestBed.inject(HttpClient)).toBeInstanceOf(HttpClient);
  });
});
