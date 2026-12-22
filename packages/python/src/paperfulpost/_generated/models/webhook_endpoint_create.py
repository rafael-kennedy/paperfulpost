from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.webhook_endpoint_create_enabled_events_item import WebhookEndpointCreateEnabledEventsItem
from ..models.webhook_endpoint_create_payload_style import WebhookEndpointCreatePayloadStyle
from ..types import UNSET, Unset
from typing import cast

if TYPE_CHECKING:
  from ..models.metadata import Metadata





T = TypeVar("T", bound="WebhookEndpointCreate")



@_attrs_define
class WebhookEndpointCreate:
    """ 
        Attributes:
            url (str):
            enabled_events (list[WebhookEndpointCreateEnabledEventsItem] | Unset): ["*"] for every event type, or a non-
                empty list of event types. An empty list is refused. Example: ['*'].
            payload_style (WebhookEndpointCreatePayloadStyle | Unset):  Default: WebhookEndpointCreatePayloadStyle.RICH.
            metadata (Metadata | Unset): Any JSON object up to 4 KB serialized, 5 levels deep and 50 keys. No personal data.
                On signature requests, top-level string values can be filtered on.
     """

    url: str
    enabled_events: list[WebhookEndpointCreateEnabledEventsItem] | Unset = UNSET
    payload_style: WebhookEndpointCreatePayloadStyle | Unset = WebhookEndpointCreatePayloadStyle.RICH
    metadata: Metadata | Unset = UNSET
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.metadata import Metadata # noqa: PLC0415
        url = self.url

        enabled_events: list[str] | Unset = UNSET
        if not isinstance(self.enabled_events, Unset):
            enabled_events = []
            for enabled_events_item_data in self.enabled_events:
                enabled_events_item = enabled_events_item_data.value
                enabled_events.append(enabled_events_item)



        payload_style: str | Unset = UNSET
        if not isinstance(self.payload_style, Unset):
            payload_style = self.payload_style.value


        metadata: dict[str, Any] | Unset = UNSET
        if not isinstance(self.metadata, Unset):
            metadata = self.metadata.to_dict()


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "url": url,
        })
        if enabled_events is not UNSET:
            field_dict["enabled_events"] = enabled_events
        if payload_style is not UNSET:
            field_dict["payload_style"] = payload_style
        if metadata is not UNSET:
            field_dict["metadata"] = metadata

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.metadata import Metadata # noqa: PLC0415
        d = dict(src_dict)
        url = d.pop("url")

        _enabled_events = d.pop("enabled_events", UNSET)
        enabled_events: list[WebhookEndpointCreateEnabledEventsItem] | Unset = UNSET
        if _enabled_events is not UNSET:
            enabled_events = []
            for enabled_events_item_data in _enabled_events:
                enabled_events_item = WebhookEndpointCreateEnabledEventsItem(enabled_events_item_data)



                enabled_events.append(enabled_events_item)


        _payload_style = d.pop("payload_style", UNSET)
        payload_style: WebhookEndpointCreatePayloadStyle | Unset
        if isinstance(_payload_style,  Unset):
            payload_style = UNSET
        else:
            payload_style = WebhookEndpointCreatePayloadStyle(_payload_style)




        _metadata = d.pop("metadata", UNSET)
        metadata: Metadata | Unset
        if isinstance(_metadata,  Unset):
            metadata = UNSET
        else:
            metadata = Metadata.from_dict(_metadata)




        webhook_endpoint_create = cls(
            url=url,
            enabled_events=enabled_events,
            payload_style=payload_style,
            metadata=metadata,
        )


        webhook_endpoint_create.additional_properties = d
        return webhook_endpoint_create

    @property
    def additional_keys(self) -> list[str]:
        return list(self.additional_properties.keys())

    def __getitem__(self, key: str) -> Any:
        return self.additional_properties[key]

    def __setitem__(self, key: str, value: Any) -> None:
        self.additional_properties[key] = value

    def __delitem__(self, key: str) -> None:
        del self.additional_properties[key]

    def __contains__(self, key: str) -> bool:
        return key in self.additional_properties
