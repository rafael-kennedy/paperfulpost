from __future__ import annotations

from collections.abc import Mapping
from typing import Any, TypeVar, BinaryIO, TextIO, TYPE_CHECKING, Generator

from attrs import define as _attrs_define
from attrs import field as _attrs_field

from ..types import UNSET, Unset

from ..models.webhook_endpoint_object import WebhookEndpointObject
from ..models.webhook_endpoint_payload_style import WebhookEndpointPayloadStyle
from typing import cast

if TYPE_CHECKING:
  from ..models.metadata import Metadata





T = TypeVar("T", bound="WebhookEndpoint")



@_attrs_define
class WebhookEndpoint:
    """ 
        Attributes:
            id (str):
            object_ (WebhookEndpointObject):
            livemode (bool):
            created (str):
            url (str):
            enabled_events (list[str]):
            payload_style (WebhookEndpointPayloadStyle):
            secret (None | str): The signing secret, only in the create response. A create replayed with the same
                Idempotency-Key (after a lost response, for example) returns secret: null; delete the endpoint and create it
                again to get a new secret.
            metadata (Metadata): Any JSON object up to 4 KB serialized, 5 levels deep and 50 keys. No personal data. On
                signature requests, top-level string values can be filtered on.
     """

    id: str
    object_: WebhookEndpointObject
    livemode: bool
    created: str
    url: str
    enabled_events: list[str]
    payload_style: WebhookEndpointPayloadStyle
    secret: None | str
    metadata: Metadata
    additional_properties: dict[str, Any] = _attrs_field(init=False, factory=dict)





    def to_dict(self) -> dict[str, Any]:
        from ..models.metadata import Metadata # noqa: PLC0415
        id = self.id

        object_ = self.object_.value

        livemode = self.livemode

        created = self.created

        url = self.url

        enabled_events = self.enabled_events



        payload_style = self.payload_style.value

        secret: None | str
        secret = self.secret

        metadata = self.metadata.to_dict()


        field_dict: dict[str, Any] = {}
        field_dict.update(self.additional_properties)
        field_dict.update({
            "id": id,
            "object": object_,
            "livemode": livemode,
            "created": created,
            "url": url,
            "enabled_events": enabled_events,
            "payload_style": payload_style,
            "secret": secret,
            "metadata": metadata,
        })

        return field_dict



    @classmethod
    def from_dict(cls: type[T], src_dict: Mapping[str, Any]) -> T:
        from ..models.metadata import Metadata # noqa: PLC0415
        d = dict(src_dict)
        id = d.pop("id")

        object_ = WebhookEndpointObject(d.pop("object"))




        livemode = d.pop("livemode")

        created = d.pop("created")

        url = d.pop("url")

        enabled_events = cast(list[str], d.pop("enabled_events"))


        payload_style = WebhookEndpointPayloadStyle(d.pop("payload_style"))




        def _parse_secret(data: object) -> None | str:
            if data is None:
                return data
            return cast(None | str, data)

        secret = _parse_secret(d.pop("secret"))


        metadata = Metadata.from_dict(d.pop("metadata"))




        webhook_endpoint = cls(
            id=id,
            object_=object_,
            livemode=livemode,
            created=created,
            url=url,
            enabled_events=enabled_events,
            payload_style=payload_style,
            secret=secret,
            metadata=metadata,
        )


        webhook_endpoint.additional_properties = d
        return webhook_endpoint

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
